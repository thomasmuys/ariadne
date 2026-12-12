import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TermList } from './term-list.ts';

describe('TermList', () => {
  let database: OpenedDatabase;
  let now: number;
  let list: TermList;

  beforeEach(() => {
    database = openDatabase(':memory:');
    now = 0;
    list = new TermList(database.db, 'page_search', () => now);
  });
  afterEach(() => {
    if (database.db.$client.open) database.close();
  });

  /** Puts words in the index the way a page's title does. */
  const index = (...titles: string[]) => {
    const insert = database.db.$client.prepare(
      'INSERT INTO page_search (page_id, title) VALUES (?, ?)',
    );
    database.db.$client.transaction(() => {
      for (const title of titles) insert.run(crypto.randomUUID(), title);
    })();
  };

  /** Lets the background steps run. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

  it('reads a small index at once, with how many items hold each word', () => {
    index('Lantern plans 2026', 'Lantern');
    const terms = list.current();
    expect(terms?.terms).toEqual(['lantern', 'plans']);
    expect([...(terms?.docs ?? [])]).toEqual([2, 1]);
  });

  it('reads again once the index changed and the keep time passed', () => {
    index('Lantern');
    expect(list.current()?.terms).toEqual(['lantern']);
    index('Planning');
    // A read of 0 ms is kept 0 ms: the change shows at once.
    expect(list.current()?.terms).toEqual(['lantern', 'planning']);
  });

  it('keeps the list while a slow read is recent', () => {
    let reads = 0;
    const slow = new TermList(database.db, 'page_search', () => {
      reads += 1;
      // The third call ends the first read, 10 ms in: kept 200 ms after it.
      return now + (reads === 3 ? 10 : 0);
    });
    index('Lantern');
    expect(slow.current()?.terms).toEqual(['lantern']);
    index('Planning');
    now = 100;
    expect(slow.current()?.terms).toEqual(['lantern']);
    now = 300;
    expect(slow.current()?.terms).toEqual(['lantern', 'planning']);
  });

  it('reads a big index in steps in the background', async () => {
    index(...Array.from({ length: 2500 }, (_, at) => `word${at} ${at}`));
    expect(list.current()).toBeUndefined();
    await settle();
    expect(list.current()?.terms).toHaveLength(2500);
  });

  it('stops reading when the database closes', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    index(...Array.from({ length: 2500 }, (_, at) => `word${at}`));
    list.current();
    database.close();
    await settle();
    // Only its own: tests share a worker, so another file's late timer may
    // log through the same console meanwhile.
    const own = error.mock.calls.filter(([text]) =>
      String(text).startsWith('[search]'),
    );
    expect(own).toEqual([]);
    error.mockRestore();
  });

  it('says once that a read failed, and tries again later', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    database.db.$client.exec('DROP TABLE page_search');
    expect(list.current()).toBeUndefined();
    expect(list.current()).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    now = 20_000;
    list.current();
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('reads the task index too', () => {
    const tasks = new TermList(database.db, 'task_search');
    database.db.$client
      .prepare(
        'INSERT INTO task_search (rowid, task_id, title) VALUES (1, ?, ?)',
      )
      .run('t', 'Lantern');
    expect(tasks.current()?.terms).toEqual(['lantern']);
  });
});
