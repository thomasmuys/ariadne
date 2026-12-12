import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { matchQuery } from '../search.ts';
import { termsOf, widerQuery } from '../search-terms/near-words.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { startHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import {
  catchUpInBackground,
  inTitle,
  TaskSearch,
  WRITE_BODY,
} from './search.ts';
import { TaskStore } from './store.ts';

describe('TaskSearch', () => {
  let database: OpenedDatabase;
  let store: TaskStore;
  let search: TaskSearch;

  beforeEach(() => {
    database = openDatabase(':memory:');
    store = new TaskStore(database.db);
    search = new TaskSearch(database.db);
  });
  afterEach(() => database.close());

  const keysOf = (hits: { key: string }[]) => hits.map((hit) => hit.key);
  const keys = (query: string, limit = 5) =>
    search.search(query, { limit }).map((hit) => hit.key);

  it('finds tasks by the start of each typed word, open ones first', () => {
    const intro = store.add('Write the intro');
    store.add('Fix T-1 typo');
    const done = store.add('Write the introduction');
    store.move(done.id, { status: 'done', index: 0 });
    store.add('Write tests');
    expect(keys('writ')).toEqual(['T-4', 'T-1', 'T-3']);
    expect(keys('WRITE intro')).toEqual(['T-1', 'T-3']);
    expect(search.search('intro', { limit: 1 })).toEqual([
      {
        id: intro.id,
        key: 'T-1',
        title: 'Write the intro',
        status: 'todo',
        titleMatch: `Write the ${MATCH_START}intro${MATCH_END}`,
      },
    ]);
  });

  it('finds words inside other words and with one typo, after exact ones', () => {
    store.add('Write the intro');
    store.add('Rite of passage');
    const lantern = store.add('Hang the lantern');
    expect(keys('rite')).toEqual(['T-2', 'T-1']);
    expect(keys('rite', 1)).toEqual(['T-2']);
    expect(search.search('lanturn', { limit: 5 })).toEqual([
      {
        id: lantern.id,
        key: 'T-3',
        title: 'Hang the lantern',
        status: 'todo',
        titleMatch: `Hang the ${MATCH_START}lantern${MATCH_END}`,
      },
    ]);
    // A typed key is never read as a word with a typo.
    expect(keys('T-9')).toEqual([]);
  });

  it('lists the task with a typed key once, before title matches', () => {
    store.add('Write the intro');
    store.add('Fix T-1 typo');
    store.add('Try 1 more time');
    store.add('Fix T-10 too');
    expect(keys('T-1')).toEqual(['T-1', 'T-2']);
    expect(keys('t1')).toEqual(['T-1', 'T-2']);
    expect(keys('T-1', 1)).toEqual(['T-1']);
    expect(keys('T-99')).toEqual([]);
  });

  it('follows renames and deletes, and ignores accents and syntax', () => {
    const task = store.add('Café menu');
    expect(keys('cafe')).toEqual(['T-1']);
    store.rename(task.id, 'Lunch list');
    expect(keys('cafe')).toEqual([]);
    expect(keys('lunch')).toEqual(['T-1']);
    expect(keys('lunch" OR title:x*')).toEqual([]);
    expect(keys('  -*" ')).toEqual([]);
    store.delete(task.id);
    expect(keys('lunch')).toEqual([]);
  });

  const describe_ = (id: string, words: string) =>
    store.writeDescription(id, (doc) => {
      const content = doc.getXmlFragment('content');
      content.delete(0, content.length);
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [new Y.XmlText(words)]);
      content.insert(0, [paragraph]);
    });

  it('finds words in descriptions, after title matches, and follows edits', () => {
    const notes = store.add('Write notes');
    describe_(notes.id, 'Mention the harbour crane');
    store.add('Harbour map');
    expect(keys('harb')).toEqual(['T-2', 'T-1']);
    expect(keys('notes crane')).toEqual(['T-1']);
    // One word of several in the title still counts as a title match.
    const quay = store.add('Quay');
    describe_(quay.id, 'notes on the crane');
    expect(keys('notes crane')).toEqual(['T-1', 'T-3']);
    store.delete(quay.id);
    describe_(notes.id, 'Only the lighthouse now');
    expect(keys('crane')).toEqual([]);
    expect(keys('lighthouse')).toEqual(['T-1']);
    expect(
      database.db.$client.prepare('SELECT * FROM task_search_stale').all(),
    ).toEqual([]);
  });

  it('finds a description again once its task comes back from the trash', () => {
    const task = store.add('Ferry');
    describe_(task.id, 'timetable');
    store.trash.put([task.id]);
    expect(keys('timetable')).toEqual([]);
    store.trash.untrash([task.id]);
    expect(keys('timetable')).toEqual(['T-1']);
  });

  it('reads every description left stale, and skips a damaged one', () => {
    const task = store.add('Ferry');
    describe_(task.id, 'timetable');
    const sqlite = database.db.$client;
    // As after migration 0053: every description waits to be read.
    sqlite.prepare('UPDATE task_search SET body = NULL').run();
    sqlite
      .prepare(
        'INSERT OR IGNORE INTO task_search_stale SELECT task_id FROM task_docs',
      )
      .run();
    const broken = store.add('Timetable copy');
    sqlite
      .prepare('UPDATE task_docs SET state = ? WHERE task_id = ?')
      .run(Buffer.from([1, 2, 3]), broken.id);
    const fresh = new TaskSearch(database.db);
    expect(keysOf(fresh.search('timetable', { limit: 5 }))).toEqual([
      'T-2',
      'T-1',
    ]);
    expect(sqlite.prepare('SELECT * FROM task_search_stale').all()).toEqual([]);
  });

  /** Every description waiting to be read, as after migration 0053. */
  const allStale = () => {
    const sqlite = database.db.$client;
    sqlite.prepare('UPDATE task_search SET body = NULL').run();
    sqlite
      .prepare(
        'INSERT OR IGNORE INTO task_search_stale SELECT task_id FROM task_docs',
      )
      .run();
  };
  const staleCount = () =>
    (
      database.db.$client
        .prepare('SELECT count(*) AS n FROM task_search_stale')
        .get() as { n: number }
    ).n;

  it('reads only the descriptions changed last before a search, the rest later', async () => {
    const tasks = Array.from({ length: 70 }, (_, at) =>
      store.add(`Task ${at}`),
    );
    for (const task of tasks) describe_(task.id, 'lighthouse');
    allStale();
    // Edited after the backlog was marked: read before the next search.
    describe_(tasks[0]!.id, 'harbour crane');
    expect(keys('crane')).toEqual(['T-1']);
    expect(staleCount()).toBe(60);
    let pauses = 0;
    await search.catchUp(
      () => false,
      () => {
        pauses += 1;
        return Promise.resolve();
      },
    );
    expect(staleCount()).toBe(0);
    expect(pauses).toBe(6);
    expect(keys('lighthouse', 100)).toHaveLength(69);
  });

  it('catches up in the background, and stops when asked', async () => {
    const task = store.add('Ferry');
    describe_(task.id, 'timetable');
    allStale();
    await catchUpInBackground(database.db, { afterMs: 60_000 })();
    expect(staleCount()).toBe(1);
    const stop = catchUpInBackground(database.db, { afterMs: 0, everyMs: 5 });
    const until = async (done: () => boolean) => {
      while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await until(() => staleCount() === 0);
    // A backlog made later, more than a search reads, is read too.
    const later = Array.from({ length: 30 }, (_, at) =>
      store.add(`Later ${at}`),
    );
    for (const task of later) describe_(task.id, 'quayside');
    expect(staleCount()).toBe(30);
    await until(() => staleCount() === 0);
    await stop();
    expect(keys('quayside', 50)).toHaveLength(30);
  });

  it('searches one project, its keys included', () => {
    const projects = new ProjectStore(
      database.db,
      new PageStore(database.db),
      store,
    );
    const game = projects.create('Game').id;
    store.add('Tune the boss', { projectId: game });
    store.add('Tune the site');
    const inGame = (query: string) =>
      search.search(query, { limit: 5, projectId: game }).map((h) => h.key);
    expect(inGame('tune')).toEqual(['T-1']);
    expect(inGame('T-1')).toEqual(['T-1']);
    expect(inGame('T-2')).toEqual([]);
  });

  it('finds a task among 10,000 without a blow-up', async () => {
    const sqlite = database.db.$client;
    const insert = sqlite.prepare(
      `INSERT INTO tasks (id, number, title, status, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const at = new Date().toISOString();
    sqlite.transaction(() => {
      for (let n = 1; n <= 10_000; n += 1) {
        const title = `Task ${n} about ${n % 7 === 0 ? 'weaving' : 'spinning'} threads`;
        insert.run(randomUUID(), n, title, n % 3 ? 'todo' : 'done', n, at, at);
      }
    })();
    // Descriptions, as the host reads them in.
    sqlite
      .prepare(
        "UPDATE task_search SET body = 'Notes on the spool, the shuttle and the loom ' || rowid",
      )
      .run();
    // The index's words are read in the background at this size.
    search.search('shuttel', { limit: 5 });
    await vi.waitFor(
      () => {
        expect(search.search('shuttel', { limit: 5 })).not.toEqual([]);
      },
      { timeout: 10_000, interval: 50 },
    );
    // The slowest query's typical time: one slow call on a busy machine
    // moves a median little, a slower search moves every call. About 10 ms
    // alone, but `pnpm check` runs lint and typecheck beside the tests and
    // CI read 100 to 170 ms; the budget only catches a lost index or a
    // quadratic loop. The search's own budget is in `pnpm check:slow`.
    const slowest = Math.max(
      ...[
        'weav',
        'thread',
        'T-9999',
        's',
        'spinning 42',
        'spoo',
        // Inside words and with a typo, with no exact hit.
        'eaving',
        'shuttel',
      ].map((query) =>
        typicalMs(() => {
          expect(search.search(query, { limit: 5 }).length).toBeGreaterThan(0);
        }),
      ),
    );
    expect(slowest).toBeLessThan(500);
  });
});

describe('inTitle', () => {
  it('looks for any phrase of the queries search builds in the title', () => {
    expect(inTitle(matchQuery('Write intro') ?? '')).toBe(
      '{title} : ("Write"* OR "intro"*)',
    );
    const words = termsOf(['lantern', 'plan"s'], Uint32Array.from([2, 1]));
    expect(inTitle(widerQuery('lan 42', words) ?? '')).toBe(
      '{title} : ("lan"* OR "plan""s" OR "42"*)',
    );
    expect(inTitle('"t 3"')).toBe('{title} : ("t 3")');
  });
});

describe('task_search rows', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const rows = (database: OpenedDatabase) =>
    database.db.$client
      .prepare(
        `SELECT s.rowid AS row, t.number, s.title, s.body
         FROM task_search s LEFT JOIN tasks t ON t.id = s.task_id
         ORDER BY s.rowid`,
      )
      .all();

  it('keeps each task under its number, so no change reads every row', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-task-search-'));
    const database = openDatabase(join(dir, 'workspace.db'));
    try {
      const store = new TaskStore(database.db);
      const [first, second, third] = ['Ferry', 'Harbour', 'Crane'].map(
        (title) => store.add(title),
      );
      store.rename(second!.id, 'Lighthouse');
      store.delete(first!.id);
      store.trash.put([third!.id]);
      store.trash.untrash([third!.id]);
      expect(rows(database)).toEqual([
        { row: 2, number: 2, title: 'Lighthouse', body: null },
        { row: 3, number: 3, title: 'Crane', body: null },
      ]);
      // The text is stored by rowid, not by reading every row. FTS5 names
      // a rowid lookup `INDEX 0:=` and a full scan `INDEX 0:`.
      const plan = database.db.$client
        .prepare(`EXPLAIN QUERY PLAN ${WRITE_BODY}`)
        .all('text', second!.id) as { detail: string }[];
      expect(plan.map((step) => step.detail).join()).toContain('INDEX 0:=');
    } finally {
      database.close();
    }
  });

  it('moves the rows to their numbers with the text already read (0071)', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-task-search-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0071_task_search_by_number'),
    });
    const sqlite = old.db.$client;
    const add = (id: string, number: number, title: string) =>
      sqlite
        .prepare(
          `INSERT INTO tasks (id, number, title, status, position, created_at, updated_at)
           VALUES (?, ?, ?, 'todo', ?, '2026-12-11', '2026-12-11')`,
        )
        .run(id, number, title, number);
    // Gaps in the numbers, as after deletes: rowids and numbers differ.
    add(randomUUID(), 4, 'Ferry');
    add(randomUUID(), 9, 'Harbour');
    sqlite
      .prepare("UPDATE task_search SET body = 'timetable' WHERE title = ?")
      .run('Ferry');
    // A second row for one task and none for another, which no path makes
    // today: the migration still leaves one row each.
    sqlite
      .prepare(
        "INSERT INTO task_search (task_id, title) SELECT id, title FROM tasks WHERE title = 'Ferry'",
      )
      .run();
    sqlite.prepare("DELETE FROM task_search WHERE title = 'Harbour'").run();
    old.close();

    const database = openDatabase(file);
    try {
      expect(rows(database)).toEqual([
        { row: 4, number: 4, title: 'Ferry', body: 'timetable' },
        { row: 9, number: 9, title: 'Harbour', body: null },
      ]);
      const search = new TaskSearch(database.db);
      expect(
        search.search('timetable', { limit: 5 }).map((hit) => hit.key),
      ).toEqual(['T-4']);
    } finally {
      database.close();
    }
  });
});

describe('tasks.search over RPC', () => {
  it('returns capped hits', async () => {
    const token = createHostToken();
    const host = await startHost({ token, databasePath: ':memory:', port: 0 });
    try {
      const app = await connectClient(host.url, token);
      for (const title of [
        'Plan the trip',
        'Plan the party',
        'Pack',
        'Pay',
        'Pin',
        'Pot',
      ]) {
        await app.call('tasks.create', { title });
      }
      expect(
        result<{ title: string }[]>(
          await app.call('tasks.search', { query: 'plan', limit: 1 }),
        ).map((hit) => hit.title),
      ).toHaveLength(1);
      expect(
        result<unknown[]>(await app.call('tasks.search', { query: 'p' })),
      ).toHaveLength(5);
      expect(
        await app.call('tasks.search', { query: 'x'.repeat(501) }),
      ).toMatchObject({ error: { code: 'invalid_params' } });
    } finally {
      await host.close();
    }
  });
});
