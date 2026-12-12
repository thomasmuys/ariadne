import { DEFAULT_VIEW_SETTINGS, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { editPage, paragraph } from '../page-edit.ts';
import { TaskStore } from '../tasks/store.ts';
import { PageStore } from '../pages.ts';
import { stateText } from '../search.ts';
import { Databases } from './databases.ts';

/* Duplicating a database with or without its rows (#914). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let books: string;
let authors: string;
let rows: Record<string, string>;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  authors = pages.create(null, 'Authors').id;
  pages.setDatabase(authors, true);
  books = pages.create(null, 'Books').id;
  pages.setDatabase(books, true);
  pages.create(null, 'After');
  pages.setIcon(books, '📚');
  editPage(pages, books, (doc) =>
    doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, [paragraph('My books')]),
  );
  rows = Object.fromEntries(
    ['Dune', 'Emma', 'Tolkien'].map((title) => [
      title,
      pages.create(title === 'Tolkien' ? authors : books, title).id,
    ]),
  );
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

const byName = (id: string) =>
  new Map(databases.propertiesOf(id).map((p) => [p.name, p]));

/** Books with a rating, a self relation, a two-way author link and a view. */
function fillBooks() {
  const rating = databases.rows.addProperty(books, {
    name: 'Rating',
    type: 'number',
  });
  const sequel = databases.rows.addProperty(books, {
    name: 'Sequel',
    type: 'relation',
    relation: { to: 'database', databaseId: books },
  });
  const author = databases.rows.addProperty(books, {
    name: 'Author',
    type: 'relation',
    relation: { to: 'database', databaseId: authors, twoWay: true },
  });
  databases.rows.addProperty(books, { name: 'ID', type: 'id' });
  databases.rows.setValue(rows.Dune!, rating.id, 5);
  databases.rows.setValue(rows.Dune!, sequel.id, [rows.Emma!]);
  databases.rows.setValue(rows.Emma!, author.id, [rows.Tolkien!]);
  const view = databases.views.create(books, {
    name: 'Good ones',
    settings: {
      ...DEFAULT_VIEW_SETTINGS,
      filter: {
        join: 'and',
        items: [{ property: rating.id, operator: 'at_least', value: 4 }],
      },
    },
  });
  const template = databases.templates.create(books, undefined, undefined);
  pages.rename(template.id, 'Novel');
  databases.rows.setValue(template.id, rating.id, 3);
  databases.templates.setDefault(books, template.id);
  return { rating, view };
}

describe('duplicating a database', () => {
  it('keeps a database, values and deeper pages when duplicating the page above it', () => {
    fillBooks();
    const parent = pages.create(null, 'Library');
    pages.move(books, parent.id, 0);
    pages.create(rows.Dune!, 'Review');
    const { page } = pages.copies.duplicate(
      parent.id,
      new TaskStore(database.db),
      databases.rows,
    );
    const copy = pages.list().find((p) => p.parentId === page.id)!;
    expect(copy.isDatabase).toBe(true);
    const [dune] = databases.table(copy.id).rows;
    expect(dune!.values[byName(copy.id).get('Rating')!.id]).toBe(5);
    expect(pages.list().find((p) => p.parentId === dune!.id)?.title).toBe(
      'Review',
    );
  });

  it('copies its page, properties, views and templates, not its rows', () => {
    const { rating } = fillBooks();

    const copy = databases.duplicate(books, false, undefined);

    expect(copy).toMatchObject({
      title: 'Books copy',
      icon: '📚',
      isDatabase: true,
      parentId: null,
    });
    // Right after the original, before the page that followed it.
    const top = pages
      .list()
      .filter((p) => p.parentId === null)
      .sort((a, b) => a.position - b.position)
      .map((p) => p.title);
    expect(top).toEqual(['Authors', 'Books', 'Books copy', 'After']);
    expect(stateText(pages.load(copy.id))).toBe('My books');
    expect([...byName(copy.id).keys()]).toEqual([
      'Rating',
      'Sequel',
      'Author',
      'ID',
    ]);
    const copied = byName(copy.id);
    expect(copied.get('Rating')?.id).not.toBe(rating.id);
    expect(copied.get('Sequel')?.options.relation).toEqual({
      to: 'database',
      databaseId: copy.id,
    });
    // The other side already shows the original: the copy links one way.
    expect(copied.get('Author')?.options.relation).toEqual({
      to: 'database',
      databaseId: authors,
    });
    expect(databases.table(copy.id).rows).toEqual([]);
    const [, good] = databases.views.list(copy.id);
    expect(good?.name).toBe('Good ones');
    expect(good?.settings.filter.items).toEqual([
      { property: copied.get('Rating')?.id, operator: 'at_least', value: 4 },
    ]);
    const { templates, defaultId } = databases.templates.list(copy.id);
    expect(templates.map((t) => t.title)).toEqual(['Novel']);
    expect(defaultId).toBe(templates[0]?.id);
    expect(databases.rows.row(defaultId!)?.values).toEqual({
      [copied.get('Rating')!.id]: 3,
    });
    // The original keeps all it had.
    expect(databases.table(books).rows.map((r) => r.title)).toEqual([
      'Dune',
      'Emma',
    ]);
  });

  it('copies its rows and values, linking its own copies', () => {
    fillBooks();

    const copy = databases.duplicate(books, true, undefined);

    const copied = byName(copy.id);
    const table = databases.table(copy.id);
    const [dune, emma] = table.rows;
    expect(table.rows.map((r) => r.title)).toEqual(['Dune', 'Emma']);
    expect(dune?.id).not.toBe(rows.Dune);
    expect(dune?.values[copied.get('Rating')!.id]).toBe(5);
    expect(dune?.values[copied.get('Sequel')!.id]).toEqual([emma?.id]);
    expect(emma?.values[copied.get('Author')!.id]).toEqual([rows.Tolkien]);
    expect(table.rows.map((r) => r.values[copied.get('ID')!.id])).toEqual([
      1, 2,
    ]);
    // Tolkien's link back still names the original Emma alone.
    const back = byName(authors).get('Books')!;
    expect(databases.rows.row(rows.Tolkien!)?.values[back.id]).toEqual([
      rows.Emma,
    ]);
  });

  it('drops links to rows it left behind', () => {
    fillBooks();
    const sequel = byName(books).get('Sequel')!;
    const template = databases.templates.list(books).templates[0]!.id;
    databases.rows.setValue(template, sequel.id, [rows.Dune!]);

    const copy = databases.duplicate(books, false, undefined);

    const novel = databases.templates.list(copy.id).templates[0]!.id;
    expect(
      databases.rows.row(novel)?.values[byName(copy.id).get('Sequel')!.id],
    ).toBeUndefined();
  });

  it('points copied filters on its own rows at their copies', () => {
    fillBooks();
    const sequel = byName(books).get('Sequel')!;
    databases.views.create(books, {
      name: 'Before Emma',
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        filter: {
          join: 'and',
          items: [
            { property: sequel.id, operator: 'contains', value: rows.Emma! },
          ],
        },
      },
    });

    const copy = databases.duplicate(books, true, undefined);

    const emma = databases
      .table(copy.id)
      .rows.find((row) => row.title === 'Emma')!;
    const before = databases.views
      .list(copy.id)
      .find((view) => view.name === 'Before Emma');
    expect(before?.settings.filter.items).toEqual([
      {
        property: byName(copy.id).get('Sequel')!.id,
        operator: 'contains',
        value: emma.id,
      },
    ]);
  });

  it('keeps a two-way relation to itself two-way, between the copies', () => {
    const next = databases.rows.addProperty(books, {
      name: 'Next',
      type: 'relation',
      relation: { to: 'database', databaseId: books, twoWay: true },
    });
    databases.rows.setValue(rows.Dune!, next.id, [rows.Emma!]);

    const copy = databases.duplicate(books, true, undefined);

    const copied = byName(copy.id);
    const forth = copied.get('Next')!;
    const back = copied.get('Books')!;
    expect(forth.options.relation).toEqual({
      to: 'database',
      databaseId: copy.id,
      partnerId: back.id,
    });
    expect(back.options.relation).toMatchObject({ partnerId: forth.id });
    const [dune, emma] = databases.table(copy.id).rows;
    expect(dune?.values[forth.id]).toEqual([emma?.id]);
    expect(emma?.values[back.id]).toEqual([dune?.id]);
  });

  it('refuses a page that is no database', () => {
    const page = pages.create(null, 'Notes').id;
    expect(() => databases.duplicate(page, true, undefined)).toThrow(
      'That page is not a database.',
    );
    expect(pages.list().filter((p) => p.title === 'Notes copy')).toEqual([]);
  });
});
