import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { migrationsBefore } from '../test-migrations.ts';

const RECIPES = '00000000-0000-4000-8000-000000000001';
const SOUP = '00000000-0000-4000-8000-000000000002';
const NOTE = '00000000-0000-4000-8000-000000000003';
const AT = '2026-12-01T00:00:00.000Z';

/** A page's stored state holding one paragraph. */
function paragraph(words: string): Buffer {
  const doc = new Y.Doc();
  const block = new Y.XmlElement('paragraph');
  block.insert(0, [new Y.XmlText(words)]);
  doc.getXmlFragment('content').push([block]);
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}

describe('the row search migration (0085)', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('keeps finding pages, and finds rows by their properties', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-row-search-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore(dir, '0085_version_properties'),
    });
    const sqlite = old.db.$client;
    const page = sqlite.prepare(
      `INSERT INTO pages (id, parent_id, title, position, created_at, updated_at) VALUES (?, ?, ?, 0, '${AT}', '${AT}')`,
    );
    page.run(RECIPES, null, 'Recipes');
    page.run(SOUP, RECIPES, 'Soup');
    const docs = sqlite.prepare(
      'INSERT INTO page_docs (page_id, state) VALUES (?, ?)',
    );
    docs.run(RECIPES, paragraph('A list'));
    docs.run(SOUP, paragraph('Boil the broth'));
    sqlite
      .prepare(
        `INSERT INTO databases (page_id, created_at) VALUES (?, '${AT}')`,
      )
      .run(RECIPES);
    sqlite
      .prepare(
        `INSERT INTO properties (id, database_id, name, type, options, position, created_at) VALUES (?, ?, 'Note', 'text', '{}', 0, '${AT}')`,
      )
      .run(NOTE, RECIPES);
    sqlite
      .prepare(
        'INSERT INTO page_property_values (page_id, property_id, value) VALUES (?, ?, ?)',
      )
      .run(SOUP, NOTE, JSON.stringify('Saffron'));
    sqlite
      .prepare(
        `INSERT INTO page_versions (page_id, created_at, author, state, snapshot) VALUES (?, '${AT}', 'user', x'00', x'00')`,
      )
      .run(SOUP);
    old.close();

    const opened = openDatabase(file);
    try {
      const pages = new PageStore(opened.db);
      expect(pages.search('broth').map((hit) => hit.id)).toEqual([SOUP]);
      expect(pages.search('saffron').map((hit) => hit.id)).toEqual([SOUP]);
      // Versions from before keep no values.
      expect(pages.history(SOUP)).toHaveLength(1);
      const kept = opened.db.$client
        .prepare('SELECT properties FROM page_versions')
        .get() as { properties: string | null };
      expect(kept.properties).toBeNull();
      // New pages still get their row in the index.
      const made = pages.create(null, 'Shopping');
      expect(pages.search('shopping').map((hit) => hit.id)).toEqual([made.id]);
    } finally {
      opened.close();
    }
  });
});
