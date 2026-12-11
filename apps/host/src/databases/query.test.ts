import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { PageStore } from '../pages.ts';
import { Databases } from './databases.ts';

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let books: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  books = pages.create(null, 'Books').id;
  pages.setDatabase(books, true);
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

describe('reading a database’s rows', () => {
  it('reads every live row with its values and ID, in order', () => {
    const pagesProperty = databases.rows.addProperty(books, {
      name: 'Pages',
      type: 'number',
    });
    const [dune, odes] = databases.addRows(
      books,
      [
        { title: 'Dune', values: { Pages: 412 }, blocks: [] },
        { title: 'Odes', values: {}, blocks: [] },
      ],
      AGENT_ORIGIN,
    );
    const id = databases.rows.addProperty(books, { name: 'ID', type: 'id' });
    pages.move(odes ?? '', books, 0);

    const table = databases.table(books);

    expect(table.properties.map((p) => p.name)).toEqual(['Pages', 'ID']);
    expect(table.rows.map((row) => row.title)).toEqual(['Odes', 'Dune']);
    const read = table.rows[1];
    expect(read?.id).toBe(dune);
    // Numbered in the order the rows had when the ID came.
    expect(read?.values).toEqual({ [pagesProperty.id]: 412, [id.id]: 1 });
    expect(read?.createdBy).toBe('agent');
    expect(table.rows[0]?.values).toEqual({ [id.id]: 2 });
  });

  it('reads again only the rows asked for that are still its rows', () => {
    const [dune, odes, gone] = databases.addRows(
      books,
      ['Dune', 'Odes', 'Gone'].map((title) => ({
        title,
        values: {},
        blocks: [],
      })),
      'app',
    );
    const other = pages.create(null, 'Elsewhere').id;
    pages.delete(gone ?? '');

    const read = databases.rowsOf(books, [
      odes ?? '',
      gone ?? '',
      other,
      dune ?? '',
    ]);

    expect(read.map((row) => row.title)).toEqual(['Dune', 'Odes']);
  });

  it('refuses a page that is no database', () => {
    const plain = pages.create(null, 'Plain').id;
    expect(() => databases.table(plain)).toThrow(
      'That page is not a database.',
    );
    expect(() => databases.rowsOf(plain, [])).toThrow(
      'That page is not a database.',
    );
  });
});
