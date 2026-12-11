import {
  NO_TOKENS,
  type UsageBreakdownBy,
  type UsageFilter,
  type UsageTool,
} from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationStore } from '../conversations/store.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { PriceTable } from './price-table.ts';
import { UsageStore, type UsageOwner } from './store.ts';

let database: OpenedDatabase;
let now: Date;
let usage: UsageStore;
let projects: ProjectStore;
let game: string;
let site: string;

const RUN = '00000000-0000-4000-8000-000000000001';
const CHAT = '00000000-0000-4000-8000-000000000002';

beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Brussels');
  database = openDatabase(':memory:');
  now = new Date('2026-12-11T10:20:00Z');
  const prices = new PriceTable(database.db, {
    source: 'test',
    fetchedAt: '2026-12-01T00:00:00.000Z',
    // $1 per thousand input tokens, $2 per thousand output.
    models: {
      'claude-opus-5-5': { input: 0.001, output: 0.002 },
      'gpt-6-sol': { input: 0.001, output: 0.002 },
    },
  });
  usage = new UsageStore(database.db, () => now, prices);
  projects = new ProjectStore(
    database.db,
    new PageStore(database.db),
    new TaskStore(database.db),
  );
  game = projects.create('Game', '', []).id;
  site = projects.create('Site', '', []).id;
  database.db.$client
    .prepare(
      `INSERT INTO agent_runs (id, project_id, folder, title, permission_mode, status, created_at, updated_at)
       VALUES (?, ?, '/tmp', 'Fix the menu', 'ask', 'done', ?, ?)`,
    )
    .run(RUN, game, now.toISOString(), now.toISOString());
  new ConversationStore(database.db, () => now).create(CHAT, 'Plans');
});

afterEach(() => database.close());

interface Turn extends Partial<UsageOwner> {
  at: string;
  model?: string | null;
  session?: string;
  input?: number;
  output?: number;
}

function spend({
  at,
  tool = 'claude',
  model = tool === 'codex' ? 'gpt-6-sol' : 'claude-opus-5-5',
  session = 's1',
  input = 0,
  output = 0,
  ...owner
}: Turn) {
  now = new Date(at);
  usage.record({
    owner: {
      tool,
      connection: tool,
      identityId: null,
      projectId: null,
      ...owner,
    },
    sessionId: session,
    cumulative: false,
    reports: [
      {
        model,
        tokens: { ...NO_TOKENS, input, output },
        costUsd: null,
        reported: true,
      },
    ],
  });
}

/** A week of work: two projects, two tools, two accounts, a run and a chat. */
function seed() {
  // Game, by the run: $3 on Claude Code.
  spend({
    at: '2026-12-10T09:00:00.000Z',
    projectId: game,
    runId: RUN,
    input: 1000,
    output: 1000,
  });
  // Game, by a chat on a second Codex account: $2.
  spend({
    at: '2026-12-10T09:05:00.000Z',
    tool: 'codex',
    connection: 'codex-abcd1234',
    projectId: game,
    conversationId: CHAT,
    session: 't1',
    input: 2000,
  });
  // Site, on the 11th: $1.
  spend({
    at: '2026-12-11T08:00:00.000Z',
    projectId: site,
    session: 's2',
    input: 1000,
  });
  // Outside any project, with a model the table lacks: unpriced.
  spend({
    at: '2026-12-11T08:30:00.000Z',
    model: 'claude-x',
    session: 's3',
    input: 500,
  });
  now = new Date('2026-12-11T10:20:00Z');
}

const accountName = (id: string) =>
  id === 'codex-abcd1234' ? 'Codex work' : `${id} own`;

const summary = (by: UsageBreakdownBy, filter: UsageFilter = {}) =>
  usage.summary({ range: '7d', by, filter }, accountName);

const rows = (by: UsageBreakdownBy, filter: UsageFilter = {}) =>
  summary(by, filter).breakdown.rows.map((row) => ({
    key: row.key,
    name: row.name,
    usd: Math.round(row.cost.usd * 100) / 100,
    tokens: row.tokens.input + row.tokens.output,
    sessions: row.sessions,
    tools: row.tools,
  }));

describe('usage breakdown', () => {
  it('breaks down by model, the most spent first, unpriced last', () => {
    seed();
    expect(rows('model')).toEqual([
      {
        key: 'claude-opus-5-5',
        name: 'claude-opus-5-5',
        usd: 4,
        tokens: 3000,
        sessions: 2,
        tools: ['claude'],
      },
      {
        key: 'gpt-6-sol',
        name: 'gpt-6-sol',
        usd: 2,
        tokens: 2000,
        sessions: 1,
        tools: ['codex'],
      },
      {
        key: 'claude-x',
        name: 'claude-x',
        usd: 0,
        tokens: 500,
        sessions: 1,
        tools: ['claude'],
      },
    ]);
  });

  it('breaks down by project, naming work outside one', () => {
    seed();
    const byProject = summary('project').breakdown.rows;
    expect(
      byProject.map((row) => [row.name, row.cost.usd, row.sessions, row.tools]),
    ).toEqual([
      ['Game', 5, 2, ['claude', 'codex']],
      ['Site', 1, 1, ['claude']],
      ['No project', 0, 1, ['claude']],
    ]);
    expect(byProject[0]?.opens).toEqual({ kind: 'project', id: game });
    expect(byProject[2]?.opens).toEqual({ kind: 'project', id: null });
  });

  it('breaks down by tool and by account, each opening its filter', () => {
    seed();
    expect(
      rows('tool').map((row) => [row.name, row.usd, row.sessions]),
    ).toEqual([
      ['Claude Code', 4, 3],
      ['Codex', 2, 1],
    ]);
    const accounts = summary('account').breakdown.rows;
    expect(accounts.map((row) => [row.name, row.cost.usd])).toEqual([
      ['claude own', 4],
      ['Codex work', 2],
    ]);
    expect(accounts[1]?.opens).toEqual({
      kind: 'account',
      id: 'codex-abcd1234',
    });
  });

  it('breaks down by day, the newest first, leaving out empty days', () => {
    seed();
    expect(rows('day').map((row) => [row.key, row.usd, row.sessions])).toEqual([
      ['2026-12-10T23:00:00.000Z', 1, 2],
      ['2026-12-09T23:00:00.000Z', 5, 2],
    ]);
  });

  it('lists the runs and chats that spent most, with what they open', () => {
    seed();
    const top = summary('top').breakdown.rows;
    expect(
      top.map((row) => [row.name, row.cost.usd, row.session, row.opens]),
    ).toEqual([
      [
        'Fix the menu',
        3,
        { kind: 'run', project: 'Game' },
        { kind: 'run', id: RUN },
      ],
      [
        'Plans',
        2,
        { kind: 'conversation', project: 'Game' },
        { kind: 'conversation', id: CHAT },
      ],
      ['Claude Code session', 1, { kind: 'session', project: 'Site' }, null],
      ['Claude Code session', 0, { kind: 'session', project: '' }, null],
    ]);
  });

  it('keeps a deleted run’s usage, without a link', () => {
    seed();
    database.db.$client.prepare('DELETE FROM agent_runs').run();
    const top = summary('top').breakdown.rows[0];
    expect(top).toMatchObject({ name: 'Deleted agent run', opens: null });
  });

  it('filters everything by project, tool and account', () => {
    seed();
    const inGame = summary('model', { project: game });
    expect(inGame.cost.usd).toBe(5);
    expect(inGame.sessions).toBe(2);
    expect(inGame.tools.map((each) => each.tool)).toEqual(['claude', 'codex']);
    expect(inGame.buckets.flatMap((bucket) => bucket.tools).length).toBe(2);
    expect(inGame.breakdown.rows.map((row) => row.key)).toEqual([
      'claude-opus-5-5',
      'gpt-6-sol',
    ]);
    expect(summary('model', { project: null }).tokens.input).toBe(500);
    expect(
      summary('top', { tool: 'codex' }).breakdown.rows.map((row) => row.name),
    ).toEqual(['Plans']);
    const work = summary('project', {
      account: 'codex-abcd1234',
      project: game,
    });
    expect(work.turns).toBe(1);
    expect(work.breakdown.rows.map((row) => row.name)).toEqual(['Game']);
  });

  it('offers every tool, project and account of the range in the menus', () => {
    seed();
    const { choices } = summary('model', { tool: 'codex' });
    expect(choices.tools.sort()).toEqual(['claude', 'codex']);
    expect(choices.projects).toEqual([
      { id: game, name: 'Game' },
      { id: site, name: 'Site' },
      { id: null, name: 'No project' },
    ]);
    expect(choices.accounts).toEqual([
      { id: 'claude', name: 'claude own' },
      { id: 'codex-abcd1234', name: 'Codex work' },
    ]);
  });

  it('keeps a chosen filter in its menu when the range has none of it', () => {
    const tool: UsageTool = 'gemini';
    const { choices, turns } = summary('model', { tool, account: null });
    expect(turns).toBe(0);
    expect(choices.tools).toEqual(['gemini']);
    expect(choices.accounts).toEqual([{ id: null, name: 'Unknown account' }]);
  });
});

describe('the usage slices by project and account migrations (0088 to 0090)', () => {
  it('sums the entries an older build kept by project, account and session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-usage-by-'));
    try {
      const file = join(dir, 'workspace.db');
      const old = openDatabase(file, {
        migrationsFolder: migrationsBefore(dir, '0088_usage_slices_unhook'),
      });
      old.db.$client
        .prepare(
          "INSERT INTO projects (id, name, position, created_at, updated_at) VALUES ('p1', 'Game', 0, '', '')",
        )
        .run();
      const entry = old.db.$client.prepare(
        `INSERT INTO usage_entries (at, tool, model, connection, project_id, session_id, input, output)
         VALUES (?, 'claude', 'claude-opus-5-5', ?, ?, ?, ?, ?)`,
      );
      entry.run('2026-12-11T08:01:00.000Z', 'claude', 'p1', 's1', 1000, 0);
      entry.run('2026-12-11T08:02:00.000Z', 'claude', 'p1', 's1', 500, 100);
      entry.run('2026-12-11T08:03:00.000Z', null, null, 's2', 7, 0);
      old.close();

      const opened = openDatabase(file);
      try {
        const sql = opened.db.$client;
        expect(
          sql
            .prepare(
              'SELECT project, account, input, output, turns FROM usage_slices ORDER BY project DESC',
            )
            .all(),
        ).toEqual([
          {
            project: 'p1',
            account: 'claude',
            input: 1500,
            output: 100,
            turns: 2,
          },
          { project: '', account: '', input: 7, output: 0, turns: 1 },
        ]);
        expect(
          sql
            .prepare(
              'SELECT session, project, input, turns FROM usage_session_slices ORDER BY session',
            )
            .all(),
        ).toEqual([
          { session: 'session:s1', project: 'p1', input: 1500, turns: 2 },
          { session: 'session:s2', project: '', input: 7, turns: 1 },
        ]);
        // The trigger is back, summing by project and account.
        sql
          .prepare(
            `INSERT INTO usage_entries (at, tool, model, connection, project_id, session_id, input)
             VALUES ('2026-12-11T08:04:00.000Z', 'claude', 'claude-opus-5-5', 'claude', 'p1', 's1', 3)`,
          )
          .run();
        expect(
          sql
            .prepare(
              "SELECT input FROM usage_session_slices WHERE session = 'session:s1'",
            )
            .get(),
        ).toEqual({ input: 1503 });
      } finally {
        opened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
