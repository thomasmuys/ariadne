import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TableCache } from './table-cache.ts';

let sqlite: Database.Database;
let reads: number;
let cache: TableCache<string[]>;

beforeEach(() => {
  sqlite = new Database(':memory:');
  sqlite.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)');
  sqlite.exec('CREATE TABLE other (id INTEGER PRIMARY KEY)');
  reads = 0;
  const all = sqlite
    .prepare<[], string>('SELECT text FROM notes ORDER BY id')
    .pluck();
  cache = new TableCache(sqlite, ['notes'], () => {
    reads += 1;
    return all.all();
  });
});
afterEach(() => sqlite.close());

describe('TableCache', () => {
  it('reads once until the table changes, whatever wrote to it', () => {
    sqlite.exec("INSERT INTO notes (text) VALUES ('a')");
    expect(cache.get()).toEqual(['a']);
    expect(cache.get()).toEqual(['a']);
    expect(reads).toBe(1);

    sqlite.exec("INSERT INTO notes (text) VALUES ('b')");
    expect(cache.get()).toEqual(['a', 'b']);
    sqlite.exec("UPDATE notes SET text = 'c' WHERE text = 'a'");
    expect(cache.get()).toEqual(['c', 'b']);
    sqlite.exec("DELETE FROM notes WHERE text = 'b'");
    expect(cache.get()).toEqual(['c']);
    expect(reads).toBe(4);
  });

  it('keeps its value when other tables change', () => {
    cache.get();
    sqlite.exec('INSERT INTO other DEFAULT VALUES');
    cache.get();
    expect(reads).toBe(1);
  });

  it('never keeps what it read inside a transaction', () => {
    expect(cache.get()).toEqual([]);
    const write = sqlite.transaction(() => {
      sqlite.exec("INSERT INTO notes (text) VALUES ('gone')");
      expect(cache.get()).toEqual(['gone']);
      throw new Error('rolled back');
    });
    expect(write).toThrow('rolled back');
    // The rollback took the count back: what is kept is from before.
    expect(cache.get()).toEqual([]);
    sqlite.transaction(() => {
      sqlite.exec("INSERT INTO notes (text) VALUES ('kept')");
    })();
    expect(cache.get()).toEqual(['kept']);
  });

  it('shares one count between caches of the same tables', () => {
    const second = new TableCache(sqlite, ['notes'], () =>
      sqlite.prepare('SELECT count(*) FROM notes').pluck().get(),
    );
    expect(second.get()).toBe(0);
    cache.get();
    sqlite.exec("INSERT INTO notes (text) VALUES ('a')");
    expect(second.get()).toBe(1);
    expect(cache.get()).toEqual(['a']);
  });
});
