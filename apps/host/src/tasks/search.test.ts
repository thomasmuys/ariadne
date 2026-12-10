import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { startHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';
import { TaskSearch } from './search.ts';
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

  const keys = (query: string, limit = 5) =>
    search.search(query, limit).map((hit) => hit.key);

  it('finds tasks by the start of each typed word, open ones first', () => {
    const intro = store.add('Write the intro');
    store.add('Fix T-1 typo');
    const done = store.add('Write the introduction');
    store.move(done.id, { status: 'done', index: 0 });
    store.add('Write tests');
    expect(keys('writ')).toEqual(['T-4', 'T-1', 'T-3']);
    expect(keys('WRITE intro')).toEqual(['T-1', 'T-3']);
    expect(keys('rite')).toEqual([]);
    expect(search.search('intro', 1)).toEqual([
      { id: intro.id, key: 'T-1', title: 'Write the intro', status: 'todo' },
    ]);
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

  it('finds a task among 10,000 within 100 ms', () => {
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
    const times: number[] = [];
    for (const query of ['weav', 'thread', 'T-9999', 's', 'spinning 42']) {
      const started = performance.now();
      expect(search.search(query, 5).length).toBeGreaterThan(0);
      times.push(performance.now() - started);
    }
    expect(Math.max(...times)).toBeLessThan(100);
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
