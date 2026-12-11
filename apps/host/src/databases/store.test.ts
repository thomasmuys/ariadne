import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore, type PageChange } from '../pages.ts';

let database: OpenedDatabase;
let store: PageStore;
let changes: PageChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new PageStore(database.db);
  changes = [];
  store.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

const DAY = 24 * 60 * 60 * 1000;
const isDatabase = (id: string) =>
  store.list().find((page) => page.id === id)?.isDatabase;
const count = (table: string) =>
  (
    database.db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
      n: number;
    }
  ).n;

/** A property and a view owned by database `id`, as later parts add them. */
function addPropertyAndView(id: string): void {
  const sqlite = database.db.$client;
  sqlite
    .prepare(
      `INSERT INTO properties (id, database_id, name, type, options, position, created_at)
       VALUES ('8d6b2a49-6c7e-4c56-9b8f-0c1d2e3f4a5b', ?, 'Stage', 'select', '{"choices":[]}', 0, '2026-12-01T00:00:00.000Z')`,
    )
    .run(id);
  sqlite
    .prepare(
      `INSERT INTO views (id, database_id, name, settings, position, created_at)
       VALUES ('1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b', ?, 'All', '{}', 0, '2026-12-01T00:00:00.000Z')`,
    )
    .run(id);
}

describe('turning a page into a database', () => {
  it('marks the page, keeps its subpages as rows and tells clients', () => {
    const recipes = store.create(null, 'Recipes');
    const soup = store.create(recipes.id, 'Soup');
    store.changes.next();
    changes = [];

    const page = store.setDatabase(recipes.id, true, 'app');

    expect(page.isDatabase).toBe(true);
    expect(isDatabase(recipes.id)).toBe(true);
    expect(isDatabase(soup.id)).toBe(false);
    expect(store.list().find((p) => p.id === soup.id)?.parentId).toBe(
      recipes.id,
    );
    expect(changes).toEqual([{ kind: 'tree', origin: 'app' }]);
    const sent = store.changes.next();
    expect(sent.rows?.changed.map((p) => [p.title, p.isDatabase])).toEqual([
      ['Recipes', true],
    ]);
  });

  it('changes nothing when the page already is what was asked', () => {
    const page = store.create(null, 'Recipes');
    store.setDatabase(page.id, false, 'app');
    store.setDatabase(page.id, true, 'app');
    changes = [];
    expect(store.setDatabase(page.id, true, 'app').isDatabase).toBe(true);
    expect(changes).toEqual([]);
  });

  it('turns back into a page and keeps properties and views for undo', () => {
    const page = store.create(null, 'Recipes');
    store.setDatabase(page.id, true);
    addPropertyAndView(page.id);

    expect(store.setDatabase(page.id, false).isDatabase).toBe(false);
    expect(isDatabase(page.id)).toBe(false);
    expect(count('properties')).toBe(1);

    expect(store.setDatabase(page.id, true).isDatabase).toBe(true);
    expect(count('properties')).toBe(1);
    expect(count('views')).toBe(1);
  });

  it('forgets a database turned back into a page after 30 days', () => {
    const page = store.create(null, 'Recipes');
    const kept = store.create(null, 'Books');
    store.setDatabase(page.id, true);
    store.setDatabase(kept.id, true);
    addPropertyAndView(page.id);
    store.setDatabase(page.id, false);

    const soon = new Date(Date.now() + 29 * DAY);
    expect(store.databases.purgeExpired(soon)).toEqual([]);
    const later = new Date(Date.now() + 31 * DAY);
    expect(store.databases.purgeExpired(later)).toEqual([page.id]);

    expect(count('properties')).toBe(0);
    expect(count('views')).toBe(0);
    expect(isDatabase(kept.id)).toBe(true);
    // Turned on again, it starts empty.
    expect(store.setDatabase(page.id, true).isDatabase).toBe(true);
  });

  it('goes to the trash and back as a database, and is gone with the page', () => {
    const page = store.create(null, 'Recipes');
    store.create(page.id, 'Soup');
    store.setDatabase(page.id, true);
    addPropertyAndView(page.id);

    store.delete(page.id);
    const restored = store.trash.untrash(page.id);
    expect(restored.find((p) => p.id === page.id)?.isDatabase).toBe(true);

    store.delete(page.id);
    store.trash.deleteForever(page.id);
    expect(count('databases')).toBe(0);
    expect(count('properties')).toBe(0);
  });

  it('refuses a page in the trash', () => {
    const page = store.create(null, 'Recipes');
    store.delete(page.id);
    expect(() => store.setDatabase(page.id, true)).toThrow('Page not found');
  });

  it('keeps the mark when the page is renamed or moved', () => {
    const page = store.create(null, 'Recipes');
    const home = store.create(null, 'Home');
    store.setDatabase(page.id, true);
    expect(store.rename(page.id, 'Meals').isDatabase).toBe(true);
    expect(store.move(page.id, home.id, 0)[0]?.isDatabase).toBe(true);
  });
});
