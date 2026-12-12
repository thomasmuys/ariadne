import {
  DEFAULT_VIEW_SETTINGS,
  MAX_DATABASE_VIEWS,
  type DatabaseViewSettings,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { views as viewTable } from '../db/databases-schema.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { SavedViewStore } from '../tasks/saved-views.ts';
import { DatabaseViewStore, type ViewsChange } from './views.ts';

let database: OpenedDatabase;
let pages: PageStore;
let views: DatabaseViewStore;
let heard: Omit<ViewsChange, 'origin'>[];
let recipes: string;

const names = (list: { name: string }[]) => list.map((view) => view.name);

const filtered: DatabaseViewSettings = {
  ...DEFAULT_VIEW_SETTINGS,
  filter: {
    join: 'and',
    items: [{ property: 'title', operator: 'contains', value: 'soup' }],
  },
  sorts: [{ property: 'title', direction: 'descending' }],
  hidden: ['p1'],
  widths: { title: 320 },
  wrap: true,
  calculations: { title: 'count' },
};

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  heard = [];
  views = new DatabaseViewStore(database.db, ({ databaseId, views }) =>
    heard.push({ databaseId, views }),
  );
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
});
afterEach(() => database.close());

describe('views of a database', () => {
  it('starts every database with one table, made once', () => {
    const first = views.list(recipes);
    expect(names(first)).toEqual(['Table']);
    expect(first[0]?.settings).toEqual(DEFAULT_VIEW_SETTINGS);
    expect(heard).toHaveLength(1);
    expect(views.list(recipes)).toEqual(first);
    expect(heard).toHaveLength(1);
  });

  it('refuses a page that is not a database', () => {
    const plain = pages.create(null, 'Plain').id;
    expect(() => views.list(plain)).toThrow('not a database');
    pages.setDatabase(recipes, false);
    expect(() => views.create(recipes, { name: 'Later' })).toThrow(
      'not a database',
    );
  });

  it('adds, renames, keeps settings and tells every listener', () => {
    const [table] = views.list(recipes);
    const done = views.create(recipes, { name: 'Done', settings: filtered });
    const mine = views.create(recipes, {
      name: 'Mine',
      after: table?.id,
    });
    expect(names(views.list(recipes))).toEqual(['Table', 'Mine', 'Done']);
    expect(done.settings).toEqual(filtered);

    const renamed = views.update(done.id, { name: 'Finished' });
    expect(renamed.name).toBe('Finished');
    expect(renamed.settings).toEqual(filtered);
    const changed = views.update(mine.id, { settings: filtered });
    expect(changed.settings).toEqual(filtered);
    expect(changed.name).toBe('Mine');
    expect(names(heard.at(-1)?.views ?? [])).toEqual([
      'Table',
      'Mine',
      'Finished',
    ]);
  });

  it('copies a view right after it with its settings', () => {
    views.list(recipes);
    const done = views.create(recipes, { name: 'Done', settings: filtered });
    views.create(recipes, { name: 'Last' });
    const copy = views.duplicate(done.id);
    const again = views.duplicate(done.id);
    expect(copy.settings).toEqual(filtered);
    expect(names(views.list(recipes))).toEqual([
      'Table',
      'Done',
      'Done copy 2',
      'Done copy',
      'Last',
    ]);
    expect(again.name).toBe('Done copy 2');
  });

  it('moves a view and answers with the new order', () => {
    const [table] = views.list(recipes);
    views.create(recipes, { name: 'B' });
    views.create(recipes, { name: 'C' });
    expect(names(views.move(table?.id ?? '', 2))).toEqual(['B', 'C', 'Table']);
    expect(names(views.move(table?.id ?? '', 0))).toEqual(['Table', 'B', 'C']);
    expect(names(views.move(table?.id ?? '', 99))).toEqual(['B', 'C', 'Table']);
  });

  it('deletes with a snapshot that puts it back where it stood', () => {
    const [table] = views.list(recipes);
    const done = views.create(recipes, { name: 'Done', settings: filtered });
    views.create(recipes, { name: 'Last' });
    const snapshot = views.delete(done.id);
    expect(snapshot.position).toBe(1);
    expect(names(views.list(recipes))).toEqual(['Table', 'Last']);

    const back = views.restore(snapshot);
    expect(back).toEqual(done);
    expect(names(views.list(recipes))).toEqual(['Table', 'Done', 'Last']);
    expect(() => views.restore(snapshot)).toThrow('back already');

    views.delete(done.id);
    views.delete(table?.id ?? '');
    const [last] = views.list(recipes);
    expect(() => views.delete(last?.id ?? '')).toThrow('at least one view');
  });

  it('keeps at most so many views', () => {
    views.list(recipes);
    for (let n = 1; n < MAX_DATABASE_VIEWS; n += 1) {
      views.create(recipes, { name: `View ${n}` });
    }
    expect(() => views.create(recipes, { name: 'One more' })).toThrow(
      `${MAX_DATABASE_VIEWS} views`,
    );
  });

  it('reads stored settings entry by entry and keeps what it does not know', () => {
    const [table] = views.list(recipes);
    const id = table?.id ?? '';
    database.db
      .update(viewTable)
      .set({
        settings: {
          layout: 'map',
          filter: {
            join: 'or',
            items: [
              { property: 'title', operator: 'contains', value: 'a' },
              { property: 'title', operator: 'sounds_like', value: 'b' },
              { join: 'and', conditions: [{ property: 'x', operator: '?' }] },
            ],
          },
          sorts: [{ property: 'title', direction: 'sideways' }],
          widths: { title: 300, p1: 5 },
          calculations: { title: 'count', p1: 'mode' },
          groupBy: 'p2',
          subGroupBy: 7,
          dateGrouping: 'decade',
          hideEmptyGroups: 'yes',
          groupOrder: { p2: ['a', 'b'], p3: 'a' },
          folded: ['p2:a', 9],
          cardSize: 'large',
          cover: 'big',
          swimlanes: 'big',
          dateBy: 3,
          calendarRange: 'year',
          timelineZoom: 'day',
        } as unknown as DatabaseViewSettings,
      })
      .where(eq(viewTable.id, id))
      .run();

    const [read] = views.list(recipes);
    expect(read?.settings).toEqual({
      ...DEFAULT_VIEW_SETTINGS,
      filter: {
        join: 'or',
        items: [{ property: 'title', operator: 'contains', value: 'a' }],
      },
      widths: { title: 300 },
      calculations: { title: 'count' },
      groupBy: 'p2',
      groupOrder: { p2: ['a', 'b'] },
      folded: ['p2:a'],
      cardSize: 'large',
      timelineZoom: 'day',
    });

    views.update(id, { settings: filtered });
    const [stored] = database.db
      .select()
      .from(viewTable)
      .where(eq(viewTable.id, id))
      .all();
    expect(stored?.settings).toMatchObject({ swimlanes: 'big', wrap: true });
  });

  it('leaves task views alone, and task views leave these', () => {
    const tasks = new SavedViewStore(database.db, () => undefined);
    views.list(recipes);
    expect(tasks.list()).toEqual([]);
    tasks.create({
      projectId: null,
      name: 'Table',
      settings: {
        layout: 'list',
        filters: {
          priority: 'any',
          due: 'any',
          label: 'any',
          epic: 'any',
          sprint: 'any',
          field: 'any',
          sort: 'manual',
          group: 'none',
        },
        table: { order: [], hidden: [] },
      },
    });
    expect(names(views.list(recipes))).toEqual(['Table']);
    expect(names(tasks.list())).toEqual(['Table']);
  });
});
