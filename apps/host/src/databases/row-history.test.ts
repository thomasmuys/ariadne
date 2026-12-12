import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageStore } from '../pages.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';
import { rowVersion } from './row-versions.ts';

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let changes: Omit<DatabaseChange, 'origin'>[];
let recipes: string;
let soup: string;
let stage: { id: string; done: string; started: string };
let note: string;

/** A one-paragraph update to page `id`, as an editor would send it. */
function write(id: string, words: string, origin?: unknown): void {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, pages.load(id));
  const before = Y.encodeStateVector(doc);
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.insert(0, [new Y.XmlText(words)]);
  doc.getXmlFragment('content').push([paragraph]);
  pages.applyUpdate(id, Y.encodeStateAsUpdate(doc, before), origin);
  doc.destroy();
}

beforeEach(() => {
  database = openDatabase(':memory:');
  // A version only when someone else edits, within a test's time.
  pages = new PageStore(database.db, { versionPauseMs: 60_000 });
  databases = new Databases(database.db, pages);
  changes = [];
  databases.onChange(({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
  soup = pages.create(recipes, 'Soup').id;
  const status = databases.rows.addProperty(recipes, {
    name: 'Stage',
    type: 'status',
  });
  const [started = '', , done = ''] = (status.options.choices ?? []).map(
    (c) => c.id,
  );
  stage = { id: status.id, started, done };
  note = databases.rows.addProperty(recipes, { name: 'Note', type: 'text' }).id;
  databases.rows.addProperty(recipes, { name: 'ID', type: 'id' });
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

describe('a row’s history', () => {
  it('keeps the values people set beside the text, and restores both', () => {
    write(soup, 'Boil water');
    databases.rows.setValue(soup, stage.id, stage.started);
    databases.rows.setValue(soup, note, 'Spicy');
    // An agent's change saves a version of the user's work first.
    databases.rows.setValue(soup, stage.id, stage.done, AGENT_ORIGIN);
    const [kept] = pages.history(soup);
    expect(kept?.author).toBe('user');

    const version = rowVersion(database.db, soup, kept?.id ?? 0);
    expect(version?.properties.map((p) => p.name)).toEqual(['Stage', 'Note']);
    // The ID is Ariadne's own, so no version keeps it.
    expect(version?.values).toEqual({
      [stage.id]: stage.started,
      [note]: 'Spicy',
    });
    expect(version?.now).toEqual({ [stage.id]: stage.done, [note]: 'Spicy' });

    databases.rows.setValue(soup, note, null, AGENT_ORIGIN);
    write(soup, 'Add salt', AGENT_ORIGIN);
    changes = [];
    pages.restore(soup, kept?.id ?? 0);

    const row = databases.rows.row(soup);
    expect(row?.values[stage.id]).toBe(stage.started);
    expect(row?.values[note]).toBe('Spicy');
    expect(Object.keys(row?.values ?? {})).toHaveLength(3);
    expect(changes).toEqual([{ databaseId: recipes, rows: [soup] }]);
    // The restore itself can be taken back: the agent's values were kept.
    const [restored, before] = pages.history(soup);
    expect(restored?.restoredFrom).toBe(kept?.createdAt);
    expect(rowVersion(database.db, soup, before?.id ?? 0)?.values).toEqual({
      [stage.id]: stage.done,
    });
  });

  it('saves a version when only the values changed since the last', () => {
    write(soup, 'Boil water');
    pages.flushHistory();
    expect(pages.history(soup)).toHaveLength(1);
    databases.rows.setValue(soup, note, 'Spicy');
    pages.flushHistory();
    expect(pages.history(soup)).toHaveLength(2);
    // Nothing new: no third version.
    databases.rows.setValue(soup, note, 'Spicy');
    pages.flushHistory();
    expect(pages.history(soup)).toHaveLength(2);
  });

  it('leaves values out of pages that are no rows', () => {
    const plain = pages.create(null, 'Plain').id;
    write(plain, 'Hello');
    pages.flushHistory();
    const [version] = pages.history(plain);
    expect(rowVersion(database.db, plain, version?.id ?? 0)).toBeNull();
    expect(() => rowVersion(database.db, plain, 9999)).toThrow(
      'Version not found',
    );
  });

  it('keeps a row’s own value when the version’s option is gone', () => {
    databases.rows.setValue(soup, note, 'Spicy');
    const extra = databases.rows.addChoice(stage.id, 'Tasting');
    databases.rows.setValue(soup, stage.id, extra.id);
    pages.flushHistory();
    const [kept] = pages.history(soup);
    databases.rows.setValue(soup, stage.id, stage.done, AGENT_ORIGIN);
    databases.rows.setValue(soup, note, 'Mild', AGENT_ORIGIN);
    const property = databases.rows.row(soup)?.properties[0];
    const choices = property?.options.choices?.filter((c) => c.id !== extra.id);
    // Deleting the option leaves the row's value unreadable for it.
    database.db.$client
      .prepare('UPDATE properties SET options = ? WHERE id = ?')
      .run(JSON.stringify({ choices }), stage.id);

    pages.restore(soup, kept?.id ?? 0);
    const row = databases.rows.row(soup);
    expect(row?.values[stage.id]).toBe(stage.done);
    expect(row?.values[note]).toBe('Spicy');
  });
});

describe('finding rows by their properties', () => {
  it('finds a row by its text and option names, and shows the match', () => {
    databases.rows.setValue(soup, note, 'Saffron broth');
    databases.rows.setValue(soup, stage.id, stage.done);
    const [hit] = pages.search('saffron');
    expect(hit?.id).toBe(soup);
    expect(hit?.snippet).toContain('broth');
    expect(pages.search('done').map((h) => h.id)).toEqual([soup]);
  });

  it('follows renamed options, deleted properties and turning the database off', () => {
    databases.rows.setValue(soup, note, 'Saffron');
    databases.properties.change(note, { type: 'number' });
    expect(pages.search('saffron')).toEqual([]);
    databases.properties.restore({
      property: {
        id: note,
        databaseId: recipes,
        name: 'Note',
        type: 'text',
        options: {},
      },
      position: 1,
      values: [{ rowId: soup, value: 'Saffron' }],
    });
    expect(pages.search('saffron').map((h) => h.id)).toEqual([soup]);

    pages.setDatabase(recipes, false);
    expect(pages.search('saffron')).toEqual([]);
    pages.setDatabase(recipes, true);
    expect(pages.search('saffron').map((h) => h.id)).toEqual([soup]);

    // Moved out of the database, it is no row and its values are unseen.
    pages.move(soup, null, 0);
    expect(pages.search('saffron')).toEqual([]);
  });

  it('keeps a trashed row’s words for when it comes back', () => {
    databases.rows.setValue(soup, note, 'Saffron');
    pages.delete(soup);
    expect(pages.search('saffron')).toEqual([]);
    pages.trash.untrash(soup);
    expect(pages.search('saffron').map((h) => h.id)).toEqual([soup]);
  });

  it('reads every row’s words again when the index changes', () => {
    databases.rows.setValue(soup, note, 'Saffron');
    database.db.$client.prepare(`UPDATE page_search SET properties = ''`).run();
    database.db.$client
      .prepare(`DELETE FROM workspace_meta WHERE key = 'search.body_version'`)
      .run();
    const again = new PageStore(database.db);
    expect(again.search('saffron').map((h) => h.id)).toEqual([soup]);
  });
});
