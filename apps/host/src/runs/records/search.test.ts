import {
  MATCH_END,
  MATCH_START,
  runPasses,
  type AgentRun,
  type RunFilter,
  type RunState,
} from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { migrationsBefore } from '../../test-migrations.ts';
import { RunRecords } from './records.ts';
import { RunSearch } from './search.ts';

let database: OpenedDatabase;
let records: RunRecords;
let search: RunSearch;
let n = 0;

beforeEach(() => {
  database = openDatabase(':memory:');
  records = new RunRecords({
    db: database.db,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    pendingOf: () => [],
  });
  search = new RunSearch(database.db);
  addProject('game');
  addProject('old', '2026-12-01T00:00:00.000Z');
});

afterEach(() => database.close());

function addProject(id: string, archivedAt: string | null = null): void {
  database.db.$client
    .prepare(
      `INSERT INTO projects (id, name, position, archived_at, created_at, updated_at)
       VALUES (?, ?, 0, ?, '2026-12-01', '2026-12-01')`,
    )
    .run(id, id, archivedAt);
}

const idOf = (k: number) =>
  `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;

/** Stores a run started `day` days into December, with its prompt. */
function store(
  prompt: string,
  {
    day = 10,
    projectId = 'game',
    status = 'done',
    review = null,
    connection = null,
    said = [],
  }: {
    day?: number;
    projectId?: string | null;
    status?: AgentRun['status'];
    review?: AgentRun['review'];
    connection?: string | null;
    said?: string[];
  } = {},
): string {
  n += 1;
  const id = idOf(n);
  const at = new Date(Date.UTC(2026, 11, day, 9, n)).toISOString();
  records.insert({
    id,
    projectId,
    folder: '/work/game',
    title: prompt.split('\n')[0]!,
    permissionMode: 'acceptEdits',
    status,
    review,
    connection,
    createdAt: at,
    updatedAt: at,
  });
  records.append(id, [
    { kind: 'user', text: prompt },
    { kind: 'tool', toolUseId: 't', name: 'Bash', input: '{"command":"ls"}' },
    ...said.map((text) => ({ kind: 'text' as const, text })),
  ]);
  return id;
}

const titles = (filter: Partial<RunFilter> & { query?: string } = {}) =>
  search.search({ query: '', limit: 50, ...filter }).map((hit) => hit.title);

describe('RunSearch', () => {
  it('finds runs by words in the prompt and the agent’s messages together', () => {
    store('Fix the jump', { said: ['The gravity constant was wrong.'] });
    store('Add a pause menu', { said: ['Added the menu scene.'] });
    store('Tidy the readme');

    expect(titles({ query: 'grav jump' })).toEqual(['Fix the jump']);
    expect(titles({ query: 'menu' })).toEqual(['Add a pause menu']);
    // Tool calls are not searched.
    expect(titles({ query: 'command' })).toEqual([]);
    // Newest first with no words.
    expect(titles()).toEqual([
      'Tidy the readme',
      'Add a pause menu',
      'Fix the jump',
    ]);
  });

  it('shows where the words matched', () => {
    store('Fix the jump', { said: ['The gravity constant was wrong.'] });
    const [hit] = search.search({ query: 'gravity', limit: 5 });
    expect(hit?.snippet).toContain(`${MATCH_START}gravity${MATCH_END}`);
    expect(search.search({ query: '', limit: 5 })[0]?.snippet).toBe('');
    // Not when it would only say the title again.
    expect(search.search({ query: 'jump', limit: 5 })[0]?.snippet).toBe('');
  });

  it('keeps FTS5 syntax in the words out of the query', () => {
    store('Fix "quotes" AND (stars*)');
    expect(titles({ query: '"quotes" AND (' })).toEqual([
      'Fix "quotes" AND (stars*)',
    ]);
    expect(titles({ query: 'NEAR(' })).toEqual([]);
  });

  it('keeps to a project, no project, and leaves archived projects out of all', () => {
    store('In the game');
    store('Loose', { projectId: null });
    store('Archived', { projectId: 'old' });

    expect(titles({ projectId: 'game' })).toEqual(['In the game']);
    expect(titles({ projectId: null })).toEqual(['Loose']);
    expect(titles({ projectId: 'old' })).toEqual(['Archived']);
    expect(titles()).toEqual(['Loose', 'In the game']);
  });

  it('keeps to when runs started', () => {
    store('First', { day: 1 });
    store('Fifth', { day: 5 });
    store('Ninth', { day: 9 });
    expect(
      titles({
        after: '2026-12-05T00:00:00.000Z',
        before: '2026-12-09T00:00:00.000Z',
      }),
    ).toEqual(['Fifth']);
  });

  it('keeps to an agent, counting older rows as the harness’s own', () => {
    store('Claude’s', { connection: null });
    store('Work account’s', { connection: 'claude-ab12cd34' });
    expect(titles({ connection: 'claude' })).toEqual(['Claude’s']);
    expect(titles({ connection: 'claude-ab12cd34' })).toEqual([
      'Work account’s',
    ]);
  });

  it('agrees with runPasses over every state, and still fills the limit', () => {
    const statuses: AgentRun['status'][] = [
      'queued',
      'running',
      'waiting',
      'done',
      'failed',
      'stopped',
      'interrupted',
      'cloud',
    ];
    const reviews: AgentRun['review'][] = [
      null,
      'pending',
      'accepted',
      'discarded',
    ];
    const all: { id: string; status: AgentRun['status'] }[] = [];
    for (const status of statuses)
      for (const review of reviews) {
        const id = store(`${status} ${review ?? 'none'}`, { status, review });
        all.push({ id, status });
      }
    const states: RunState[] = [
      'working',
      'waiting',
      'review',
      'queued',
      'done',
      'failed',
    ];
    const runs = search.search({ query: '', limit: 100 });
    for (const state of states) {
      const found = search.search({ query: '', limit: 100, state });
      expect(found.map((hit) => hit.id)).toEqual(
        runs.filter((run) => runPasses(run, { state })).map((run) => run.id),
      );
      expect(found.length).toBeGreaterThan(0);
      // The limit counts runs that pass, not rows read.
      expect(search.search({ query: '', limit: 1, state })).toHaveLength(1);
    }
  });

  it('drops a run’s rows with its events', () => {
    const id = store('Fix the jump');
    database.db.$client.prepare('DELETE FROM agent_runs WHERE id = ?').run(id);
    const rows = database.db.$client
      .prepare('SELECT count(*) AS count FROM run_search')
      .get() as { count: number };
    expect(rows.count).toBe(0);
  });
});

describe('the run_search migration (0074)', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('indexes the runs stored before it', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-run-search-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0074_run_search'),
    });
    const sqlite = old.db.$client;
    sqlite
      .prepare(
        `INSERT INTO agent_runs (id, folder, title, harness, permission_mode, status, created_at, updated_at)
         VALUES (?, '/work', 'Old run', 'claude', 'ask', 'done', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      )
      .run(idOf(900));
    const event = sqlite.prepare(
      "INSERT INTO agent_run_events (run_id, at, kind, data) VALUES (?, '2026-12-01T00:00:00.000Z', ?, ?)",
    );
    event.run(
      idOf(900),
      'user',
      JSON.stringify({ kind: 'user', text: 'Old run' }),
    );
    event.run(
      idOf(900),
      'result',
      JSON.stringify({
        kind: 'result',
        text: 'Renamed the lighthouse',
        isError: false,
        turns: 1,
      }),
    );
    old.close();

    const opened = openDatabase(file);
    try {
      const found = new RunSearch(opened.db).search({
        query: 'lighthouse',
        limit: 5,
      });
      expect(found.map((hit) => hit.title)).toEqual(['Old run']);
    } finally {
      opened.close();
    }
  });
});
