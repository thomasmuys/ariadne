import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase, type WorkspaceDb } from './db/index.ts';
import { WRITE_BODY, WRITE_PROPERTIES } from './search.ts';
import { migrationsBefore } from './test-migrations.ts';

function expectRowLookup(db: WorkspaceDb, sql: string, ...args: string[]) {
  const plan = db.$client
    .prepare<string[], { detail: string }>(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...args)
    .map((step) => step.detail);
  // FTS5 reports INDEX 0: for a full scan and INDEX 0:= for a rowid lookup.
  expect(plan.join('\n')).toContain('INDEX 0:=');
  expect(plan.join('\n')).toMatch(
    /SEARCH (page|conversation)_search_rows USING/,
  );
}

it.each([WRITE_BODY, WRITE_PROPERTIES])('finds one row for %s', (sql) => {
  const database = openDatabase(':memory:');
  try {
    expectRowLookup(database.db, sql, 'text', 'page');
  } finally {
    database.close();
  }
});

it.each([
  'pages_search_rename',
  'pages_search_delete',
  'conversations_search_rename',
  'conversations_search_delete',
])('%s finds the search row by rowid', (trigger) => {
  const database = openDatabase(':memory:');
  try {
    // SQLite omits trigger steps from the outer statement's query plan.
    // Explain the installed trigger's FTS write with values for NEW and OLD.
    const sql = database.db.$client
      .prepare<[string], string>(
        "SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = ?",
      )
      .pluck()
      .get(trigger);
    const write = sql?.split('BEGIN')[1]?.split(';')[0];
    if (!write) throw new Error(`Missing write in ${trigger}`);
    expectRowLookup(
      database.db,
      write.replace(/(?:new|old)\.`(?:id|title)`/gi, "'value'"),
    );
  } finally {
    database.close();
  }
});

it('keeps existing search rows and their text through migration and VACUUM', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-search-rows-'));
  const file = join(dir, 'workspace.db');
  try {
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0112_search_rowids'),
    });
    try {
      // Leave holes in both indexes. The existing text is only in FTS.
      old.db.$client.exec(`
        INSERT INTO pages (id, title, position) VALUES ('a', 'First', 1), ('b', 'Ferry', 2);
        DELETE FROM pages WHERE id = 'a';
        UPDATE page_search SET body = 'timetable', properties = 'weekend';
        INSERT INTO conversations (id, title, created_at, updated_at)
          VALUES ('a', 'First', '2026-12-01', '2026-12-01'), ('b', 'Harbour', '2026-12-01', '2026-12-01');
        DELETE FROM conversations WHERE id = 'a';
      `);
    } finally {
      old.close();
    }

    const database = openDatabase(file);
    try {
      const sqlite = database.db.$client;
      sqlite.exec(`
        VACUUM;
        INSERT INTO pages (id, title, position) VALUES ('a', 'Other', 1);
        INSERT INTO conversations (id, title, created_at, updated_at)
          VALUES ('a', 'Other', '2026-12-02', '2026-12-02');
        UPDATE pages SET title = 'Boat' WHERE id = 'b';
        UPDATE conversations SET title = 'Port' WHERE id = 'b';
        DELETE FROM pages WHERE id = 'a';
        DELETE FROM conversations WHERE id = 'a';
      `);
      expect(sqlite.prepare('SELECT rowid, * FROM page_search').all()).toEqual([
        {
          rowid: 2,
          page_id: 'b',
          title: 'Boat',
          body: 'timetable',
          properties: 'weekend',
        },
      ]);
      expect(
        sqlite.prepare('SELECT rowid, * FROM conversation_search').all(),
      ).toEqual([{ rowid: 2, conversation_id: 'b', title: 'Port' }]);
      for (const table of ['page_search_rows', 'conversation_search_rows']) {
        expect(sqlite.prepare(`SELECT id FROM ${table}`).all()).toEqual([
          { id: 'b' },
        ]);
      }
    } finally {
      database.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
