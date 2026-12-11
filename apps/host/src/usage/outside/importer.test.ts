import type { OutsideUsageStatus } from '@ariadne/contracts';
import Database from 'better-sqlite3';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { projectFolders, projects } from '../../db/schema.ts';
import { PriceTable } from '../price-table.ts';
import { UsageStore } from '../store.ts';
import { OutsideImport } from './importer.ts';

const FIXTURES = join(import.meta.dirname, 'fixtures');
const CLAUDE_SESSION = '6f0c2a4e-8b1d-4c3e-9a7f-2d5b8e1c0a93';
const CODEX_THREAD = '0199d1c2-7a3b-7c4d-9e5f-a1b2c3d4e5f6';

let home: string;
let database: OpenedDatabase;
let usage: UsageStore;
let outside: OutsideImport;
let statuses: OutsideUsageStatus[];
let claudeLog: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ariadne-outside-'));
  const claude = join(home, 'work-claude', 'projects', '-home-me-game');
  mkdirSync(claude, { recursive: true });
  claudeLog = join(claude, `${CLAUDE_SESSION}.jsonl`);
  copyFileSync(join(FIXTURES, 'claude-session.jsonl'), claudeLog);
  const codex = join(home, '.codex', 'sessions', '2026', '12', '10');
  mkdirSync(codex, { recursive: true });
  copyFileSync(
    join(FIXTURES, 'codex-rollout.jsonl'),
    join(codex, `rollout-2026-12-10T10-00-00-${CODEX_THREAD}.jsonl`),
  );
  database = openDatabase(':memory:');
  const { db } = database;
  const at = '2026-12-01T00:00:00.000Z';
  db.insert(projects)
    .values({
      id: 'game',
      name: 'Game',
      position: 0,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  db.insert(projectFolders)
    .values({ projectId: 'game', path: '/home/me/game', position: 0 })
    .run();
  usage = new UsageStore(
    db,
    () => new Date('2026-12-11T10:00:00Z'),
    new PriceTable(db, {
      source: 'test',
      fetchedAt: at,
      models: {},
    }),
  );
  statuses = [];
  outside = new OutsideImport({
    db,
    usage,
    roots: () => [
      {
        tool: 'claude',
        connection: 'claude-1234abcd',
        folder: join(home, 'work-claude'),
      },
      { tool: 'codex', connection: 'codex', folder: join(home, '.codex') },
    ],
    onStatus: (status) => statuses.push(status),
    now: () => new Date('2026-12-11T10:00:00Z'),
  });
});

afterEach(async () => {
  await outside.close();
  database.close();
  rmSync(home, { recursive: true, force: true });
});

/** Every outside turn kept: per tool, account, project and its tokens. */
function kept() {
  return database.db.$client
    .prepare(
      `SELECT tool, connection, project_id AS project, model,
         input + cache_read + cache_write + output AS tokens
       FROM usage_entries WHERE source = 'outside' ORDER BY at`,
    )
    .all();
}

function counted(outsideOn = true) {
  return usage.summary({ range: '7d', outside: outsideOn }).tokens;
}

describe('counting use outside Ariadne', () => {
  it('keeps each turn once, under its project and account', async () => {
    await outside.read();
    expect(kept()).toEqual([
      {
        tool: 'claude',
        connection: 'claude-1234abcd',
        project: 'game',
        model: 'claude-opus-5-5',
        tokens: 17788,
      },
      {
        tool: 'claude',
        connection: 'claude-1234abcd',
        project: 'game',
        model: 'claude-opus-5-5',
        tokens: 18522,
      },
      {
        tool: 'claude',
        connection: 'claude-1234abcd',
        project: 'game',
        model: 'claude-haiku-5-5',
        tokens: 1580,
      },
      // Its folder is no project's.
      {
        tool: 'codex',
        connection: 'codex',
        project: null,
        model: 'gpt-6-sol',
        tokens: 5200,
      },
      {
        tool: 'codex',
        connection: 'codex',
        project: null,
        model: 'gpt-6-sol',
        tokens: 7300,
      },
    ]);
    expect(outside.status()).toMatchObject({
      on: true,
      files: 2,
      skipped: 2,
      readAt: '2026-12-11T10:00:00.000Z',
      problem: null,
    });
    // Read again, nothing is counted twice.
    await outside.read();
    expect(kept()).toHaveLength(5);
  });

  it('reads on from where it stopped, as the log grows', async () => {
    await outside.read();
    appendFileSync(
      claudeLog,
      JSON.stringify({
        type: 'assistant',
        sessionId: CLAUDE_SESSION,
        cwd: '/home/me/game/src',
        timestamp: '2026-12-10T11:00:00.000Z',
        requestId: 'req_new',
        message: {
          id: 'msg_new',
          model: 'claude-opus-5-5',
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      }) + '\n',
    );
    await outside.read();
    expect(kept()).toHaveLength(6);
    expect(kept().at(-1)).toMatchObject({ project: 'game', tokens: 15 });
  });

  it('counts a session Ariadne ran once, as Ariadne recorded it', async () => {
    await outside.read();
    const before = counted().output;
    // Ariadne's run of the same Claude Code session ends its turn.
    usage.record({
      owner: {
        tool: 'claude',
        connection: 'claude',
        identityId: null,
        projectId: null,
      },
      sessionId: CLAUDE_SESSION,
      cumulative: 'model',
      reports: [
        {
          model: 'claude-opus-5-5',
          tokens: {
            input: 10,
            cacheRead: 0,
            cacheWrite: 0,
            output: 1_000,
            reasoning: 0,
          },
          costUsd: null,
          reported: true,
        },
      ],
    });
    // The log's turns of it are gone; Codex's stay.
    expect(kept().map((row) => (row as { tool: string }).tool)).toEqual([
      'codex',
      'codex',
    ]);
    expect(counted().output).toBe(before - 120 - 340 - 80 + 1_000);
    // The top sessions lose the log's copy too.
    const top = usage.summary({ range: '7d', by: 'top' }).breakdown.rows;
    expect(top.map((row) => row.name).sort()).toEqual([
      'Claude Code session',
      'Codex session',
    ]);
    expect(
      top.find((row) => row.name === 'Claude Code session')?.tokens.output,
    ).toBe(1_000);
    // Read anew from the start, the log adds nothing to it.
    database.db.$client.prepare('DELETE FROM usage_import_files').run();
    await outside.read();
    expect(kept()).toHaveLength(2);
  });

  it('leaves out a session an Ariadne run started, before it records anything', async () => {
    const at = '2026-12-10T10:00:00.000Z';
    database.db.$client
      .prepare(
        `INSERT INTO agent_runs (id, folder, title, permission_mode, status, session_id, created_at, updated_at)
         VALUES ('run-1', '/home/me/site', 'Fix the site', 'ask', 'working', ?, ?, ?)`,
      )
      .run(CODEX_THREAD, at, at);
    await outside.read();
    expect(kept().map((row) => (row as { tool: string }).tool)).toEqual([
      'claude',
      'claude',
      'claude',
    ]);
  });

  it('leaves imported use out while off, and catches up when on again', async () => {
    await outside.read();
    expect(counted().output).toBe(120 + 340 + 80 + 500);
    // The view's Ariadne only.
    const ariadneOnly = usage.summary({
      range: '7d',
      filter: { source: 'ariadne' },
    });
    expect(ariadneOnly.tokens.output).toBe(0);
    expect(ariadneOnly.choices.tools).toEqual(['claude', 'codex']);
    await outside.setOn(false);
    expect(statuses.at(-1)?.on).toBe(false);
    expect(counted(outside.on).output).toBe(0);
    expect(
      usage.summary({ range: '7d', outside: false }).choices.tools,
    ).toEqual([]);
    appendFileSync(
      claudeLog,
      JSON.stringify({
        type: 'assistant',
        sessionId: CLAUDE_SESSION,
        timestamp: '2026-12-10T09:05:00.000Z',
        message: { id: 'msg_late', model: 'm', usage: { output_tokens: 7 } },
      }) + '\n',
    );
    // Off: nothing is read.
    await outside.read();
    expect(kept()).toHaveLength(5);
    await outside.setOn(true);
    await outside.read();
    expect(kept()).toHaveLength(6);
    expect(counted(outside.on).output).toBe(120 + 340 + 80 + 500 + 7);
  });

  it('skips and counts a huge line without holding anything up', async () => {
    appendFileSync(claudeLog, `{"usage":"${'x'.repeat(5 * 1024 * 1024)}"}\n`);
    appendFileSync(
      claudeLog,
      JSON.stringify({
        type: 'assistant',
        sessionId: CLAUDE_SESSION,
        timestamp: '2026-12-10T09:06:00.000Z',
        message: { id: 'msg_after', model: 'm', usage: { output_tokens: 9 } },
      }) + '\n',
    );
    await outside.read();
    expect(outside.status().skipped).toBe(3);
    expect(kept()).toHaveLength(6);
  });
});

describe('counting Gemini CLI and Copilot CLI use outside Ariadne', () => {
  const ACP_SESSION = '30eb5d8c-0633-42b6-8d31-b1fe9eb3c47b';

  beforeEach(async () => {
    await outside.close();
    const chats = join(home, '.gemini', 'tmp', 'game', 'chats');
    mkdirSync(chats, { recursive: true });
    writeFileSync(join(chats, '..', '.project_root'), '/home/me/game');
    copyFileSync(
      join(FIXTURES, 'gemini-chat.jsonl'),
      join(chats, 'session-2026-12-11T21-57-aaf51384.jsonl'),
    );
    mkdirSync(join(home, '.copilot'));
    const store = new Database(join(home, '.copilot', 'session-store.db'));
    store.exec(
      readFileSync(join(FIXTURES, 'copilot-session-store.sql'), 'utf8'),
    );
    store.close();
    outside = new OutsideImport({
      db: database.db,
      usage,
      roots: () => [
        { tool: 'gemini', connection: 'gemini', folder: home },
        {
          tool: 'copilot',
          connection: 'copilot',
          folder: join(home, '.copilot'),
        },
      ],
    });
  });

  it('keeps their turns, leaving out the Copilot session an Ariadne run held', async () => {
    const at = '2026-12-11T21:51:00.000Z';
    // The run spoke to Copilot CLI over ACP, which keeps the same session id.
    database.db.$client
      .prepare(
        `INSERT INTO agent_runs (id, folder, title, permission_mode, status, harness, session_id, created_at, updated_at)
         VALUES ('run-1', '/tmp/acpcwd', 'Say hi', 'ask', 'done', 'copilot', ?, ?, ?)`,
      )
      .run(ACP_SESSION, at, at);
    await outside.read();
    expect(kept()).toEqual([
      {
        tool: 'copilot',
        connection: 'copilot',
        project: null,
        model: 'fake-model',
        tokens: 1290,
      },
      {
        tool: 'gemini',
        connection: 'gemini',
        project: 'game',
        model: 'gemini-3.1-pro-preview-customtools',
        tokens: 4401,
      },
      {
        tool: 'gemini',
        connection: 'gemini',
        project: 'game',
        model: 'gemini-3.1-pro-preview-customtools',
        tokens: 5040,
      },
    ]);
    expect(outside.status()).toMatchObject({ files: 2, skipped: 1 });
  });

  it('leaves out a Gemini CLI chat an Ariadne answer held, subagents too', async () => {
    const session = 'aaf51384-b655-4d98-9c34-17cfa23fa878';
    const sub = join(home, '.gemini', 'tmp', 'game', 'chats', session);
    mkdirSync(sub);
    appendFileSync(
      join(sub, 'helper.jsonl'),
      [
        { sessionId: 'helper', projectHash: 'x', kind: 'subagent' },
        {
          id: 'c0ffee00-0000-4000-8000-000000000001',
          timestamp: '2026-12-11T21:58:30.000Z',
          type: 'gemini',
          tokens: { input: 70, output: 7 },
          model: 'gemini-3-flash-preview',
        },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n') + '\n',
    );
    await outside.read();
    // Copilot's two, the chat's two and the subagent's one.
    expect(kept()).toHaveLength(5);
    // Ariadne's own answer over ACP, in the same session, ends its turn.
    usage.record({
      owner: {
        tool: 'gemini',
        connection: 'gemini',
        identityId: null,
        projectId: null,
      },
      sessionId: session,
      cumulative: 'session',
      reports: [
        {
          model: 'gemini-3.1-pro-preview-customtools',
          tokens: {
            input: 321,
            cacheRead: 4000,
            cacheWrite: 0,
            output: 65,
            reasoning: 12,
          },
          costUsd: null,
          reported: true,
        },
      ],
    });
    expect(kept().map((row) => (row as { tool: string }).tool)).toEqual([
      'copilot',
      'copilot',
    ]);
  });
});
