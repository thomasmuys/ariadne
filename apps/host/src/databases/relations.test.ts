import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import { AGENT_ORIGIN } from '../origins.ts';
import { Databases } from './databases.ts';
import type { DatabaseChange } from './properties.ts';

/* Relations between rows, tasks and pages, and people (#1139). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let tasks: TaskStore;
let changes: Omit<DatabaseChange, 'origin'>[];
let books: string;
let authors: string;
let bookRows: string[];
let authorRows: string[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  databases = new Databases(database.db, pages);
  books = pages.create(null, 'Books').id;
  authors = pages.create(null, 'Authors').id;
  pages.setDatabase(books, true);
  pages.setDatabase(authors, true);
  bookRows = ['Dune', 'Emma', 'Ubik'].map(
    (title) => pages.create(books, title).id,
  );
  authorRows = ['Herbert', 'Austen', 'Dick'].map(
    (title) => pages.create(authors, title).id,
  );
  changes = [];
  databases.onChange(({ databaseId, rows }) =>
    changes.push({ databaseId, rows }),
  );
});
afterEach(() => database.close());

const valueIn = (database: string, row: string, property: string) =>
  databases.table(database).rows.find((r) => r.id === row)?.values[property];

/** A two-way relation from Books to Authors, and its other side. */
function twoWay() {
  const written = databases.rows.addProperty(books, {
    name: 'Written by',
    type: 'relation',
    relation: { to: 'database', databaseId: authors, twoWay: true },
  });
  const partnerId =
    written.options.relation?.to === 'database'
      ? written.options.relation.partnerId
      : undefined;
  const back = databases
    .table(authors)
    .properties.find((p) => p.id === partnerId);
  if (!back) throw new Error('No other side');
  return { written, back };
}

describe('adding a relation', () => {
  it('to a database two-way adds the other side, named after this one', () => {
    const { written, back } = twoWay();
    expect(back.name).toBe('Books');
    expect(back.options.relation).toEqual({
      to: 'database',
      databaseId: books,
      partnerId: written.id,
    });
    expect(changes).toContainEqual({ databaseId: authors, rows: null });
  });

  it('one-way, to tasks or to pages, adds nothing elsewhere', () => {
    databases.rows.addProperty(books, {
      name: 'Todo',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    databases.rows.addProperty(books, {
      name: 'Notes',
      type: 'relation',
      relation: { to: 'pages' },
    });
    databases.rows.addProperty(books, {
      name: 'Author',
      type: 'relation',
      relation: { to: 'database', databaseId: authors },
    });
    expect(databases.table(authors).properties).toEqual([]);
  });

  it('refuses a relation to a page that is no database, or none at all', () => {
    expect(() =>
      databases.rows.addProperty(books, {
        name: 'Bad',
        type: 'relation',
        relation: { to: 'database', databaseId: bookRows[0]! },
      }),
    ).toThrow('links to a database');
    expect(() =>
      databases.rows.addProperty(books, { name: 'Bad', type: 'relation' }),
    ).toThrow('Say what the relation links to');
  });

  it('two-way within one database gives both sides their own names', () => {
    const own = databases.rows.addProperty(books, {
      name: 'Books',
      type: 'relation',
      relation: { to: 'database', databaseId: books, twoWay: true },
    });
    const names = databases.table(books).properties.map((p) => p.name);
    expect(names).toEqual(['Books', 'Books 2']);
    expect(own.options.relation).toMatchObject({ databaseId: books });
  });
});

describe('linking rows', () => {
  it('shows a two-way link on both sides and edits both', () => {
    const { written, back } = twoWay();
    changes = [];
    databases.rows.setValue(bookRows[0]!, written.id, [authorRows[0]!]);
    databases.rows.setValue(bookRows[2]!, written.id, [authorRows[0]!]);

    expect(valueIn(authors, authorRows[0]!, back.id)).toEqual([
      bookRows[0],
      bookRows[2],
    ]);
    expect(changes).toContainEqual({
      databaseId: authors,
      rows: [authorRows[0]],
    });

    // Unlinking from the other side takes it off this side too.
    databases.rows.setValue(authorRows[0]!, back.id, [bookRows[2]!]);
    expect(valueIn(books, bookRows[0]!, written.id)).toBeUndefined();
    expect(valueIn(books, bookRows[2]!, written.id)).toEqual([authorRows[0]]);
  });

  it('refuses a link to a row of another database, all or nothing', () => {
    const { written } = twoWay();
    expect(() =>
      databases.rows.setValues([
        { rowId: bookRows[0]!, values: { [written.id]: [authorRows[1]!] } },
        { rowId: bookRows[1]!, values: { [written.id]: [bookRows[2]!] } },
      ]),
    ).toThrow('links to a row of Authors');
    expect(valueIn(books, bookRows[0]!, written.id)).toBeUndefined();
    expect(valueIn(authors, authorRows[1]!, written.id)).toBeUndefined();
  });

  it('links tasks and any page', () => {
    const todo = databases.rows.addProperty(books, {
      name: 'Todo',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    const notes = databases.rows.addProperty(books, {
      name: 'Notes',
      type: 'relation',
      relation: { to: 'pages' },
    });
    const task = tasks.add('Read it').id;
    const note = pages.create(null, 'Reading list').id;
    databases.rows.setValue(bookRows[0]!, todo.id, [task]);
    databases.rows.setValue(bookRows[0]!, notes.id, [note, authorRows[1]!]);
    expect(valueIn(books, bookRows[0]!, todo.id)).toEqual([task]);
    expect(valueIn(books, bookRows[0]!, notes.id)).toEqual([
      note,
      authorRows[1],
    ]);
    expect(() =>
      databases.rows.setValue(bookRows[1]!, todo.id, [note]),
    ).toThrow('links to a task');
  });
});

describe('the trash', () => {
  it('hides a trashed row from links, keeps the link, and brings it back', () => {
    const { written, back } = twoWay();
    databases.rows.setValue(bookRows[0]!, written.id, [
      authorRows[0]!,
      authorRows[1]!,
    ]);
    pages.trash.put(authorRows[0]!);
    expect(valueIn(books, bookRows[0]!, written.id)).toEqual([authorRows[1]]);

    // An edit made while it is away keeps it, since nobody could see it.
    databases.rows.setValue(bookRows[0]!, written.id, [
      authorRows[1]!,
      authorRows[2]!,
    ]);
    pages.trash.untrash(authorRows[0]!);
    expect(valueIn(books, bookRows[0]!, written.id)).toEqual([
      authorRows[1],
      authorRows[2],
      authorRows[0],
    ]);
    expect(valueIn(authors, authorRows[0]!, back.id)).toEqual([bookRows[0]]);
  });

  it('trashing a linked row leaves the other links as they are', () => {
    const { written, back } = twoWay();
    databases.rows.setValue(bookRows[0]!, written.id, [authorRows[0]!]);
    databases.rows.setValue(bookRows[1]!, written.id, [authorRows[0]!]);
    databases.trashRows(books, [bookRows[0]!], undefined);
    expect(valueIn(authors, authorRows[0]!, back.id)).toEqual([bookRows[1]]);
    expect(valueIn(books, bookRows[1]!, written.id)).toEqual([authorRows[0]]);
  });

  it('drops links to pages deleted for good', () => {
    const notes = databases.rows.addProperty(books, {
      name: 'Notes',
      type: 'relation',
      relation: { to: 'pages' },
    });
    const note = pages.create(null, 'Gone').id;
    databases.rows.setValue(bookRows[0]!, notes.id, [note]);
    pages.trash.put(note);
    pages.trash.empty([note]);
    expect(valueIn(books, bookRows[0]!, notes.id)).toBeUndefined();
    databases.rows.setValue(bookRows[0]!, notes.id, [authorRows[0]!]);
    expect(valueIn(books, bookRows[0]!, notes.id)).toEqual([authorRows[0]]);
  });

  it('keeps links to a task in the task trash for its restore', () => {
    const todo = databases.rows.addProperty(books, {
      name: 'Todo',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    const [kept, other] = [tasks.add('Keep').id, tasks.add('Other').id];
    databases.rows.setValue(bookRows[0]!, todo.id, [kept, other]);
    tasks.trash.put([kept]);
    expect(valueIn(books, bookRows[0]!, todo.id)).toEqual([other]);
    databases.rows.setValue(bookRows[0]!, todo.id, null);
    tasks.trash.untrash([kept]);
    expect(valueIn(books, bookRows[0]!, todo.id)).toEqual([kept]);
  });
});

describe('changing a two-way relation', () => {
  it('deleting one side leaves the other one-way; undo pairs them again', () => {
    const { written, back } = twoWay();
    databases.rows.setValue(bookRows[0]!, written.id, [authorRows[0]!]);
    const snapshot = databases.properties.delete(written.id);
    const alone = databases.table(authors).properties[0];
    expect(alone?.options.relation).toEqual({
      to: 'database',
      databaseId: books,
    });
    expect(valueIn(authors, authorRows[0]!, back.id)).toEqual([bookRows[0]]);

    databases.properties.restore(snapshot);
    expect(databases.table(authors).properties[0]?.options.relation).toEqual({
      to: 'database',
      databaseId: books,
      partnerId: written.id,
    });
    databases.rows.setValue(bookRows[0]!, written.id, null);
    expect(valueIn(authors, authorRows[0]!, back.id)).toBeUndefined();
  });

  it('a copy links one way, and nothing turns into or out of a relation', () => {
    const { written } = twoWay();
    const copy = databases.properties.duplicate(written.id);
    expect(copy.options.relation).toEqual({
      to: 'database',
      databaseId: authors,
    });
    expect(() =>
      databases.properties.change(written.id, { type: 'text' }),
    ).toThrow('keeps its type');
    const title = databases.rows.addProperty(books, {
      name: 'Note',
      type: 'text',
    });
    expect(() =>
      databases.properties.change(title.id, { type: 'person' }),
    ).toThrow('nothing becomes one');
  });
});

describe('agents', () => {
  it('link by title, task key and id, and name people', () => {
    const { written, back } = twoWay();
    const todo = databases.rows.addProperty(books, {
      name: 'Todo',
      type: 'relation',
      relation: { to: 'tasks' },
    });
    const who = databases.rows.addProperty(books, {
      name: 'Who',
      type: 'person',
    });
    const task = tasks.add('Read it');
    databases.rows.setInput([
      {
        rowId: bookRows[0]!,
        values: {
          'Written by': ['herbert', authorRows[1]!],
          Todo: task.key,
          Who: ['me', 'Ann Lee <Ann@Example.com>', 'bob@example.com'],
        },
      },
    ]);
    expect(valueIn(books, bookRows[0]!, written.id)).toEqual([
      authorRows[0],
      authorRows[1],
    ]);
    expect(valueIn(authors, authorRows[1]!, back.id)).toEqual([bookRows[0]]);
    expect(valueIn(books, bookRows[0]!, todo.id)).toEqual([task.id]);
    expect(valueIn(books, bookRows[0]!, who.id)).toEqual([
      'me',
      'Ann Lee <ann@example.com>',
      'bob@example.com',
    ]);
    expect(() =>
      databases.rows.setInput([
        { rowId: bookRows[1]!, values: { 'Written by': 'Tolkien' } },
      ]),
    ).toThrow('found nothing called Tolkien');
  });

  it('reads linked titles and people in words', () => {
    const { written } = twoWay();
    databases.rows.setValue(bookRows[0]!, written.id, [authorRows[2]!]);
    const words = databases.linkWords(databases.table(books).rows);
    expect(words.title(authorRows[2]!)).toBe('Dick');
  });

  it('lists you first, then people from mail whose name holds the words', () => {
    database.db.$client
      .prepare(
        `INSERT INTO mail_messages (folder, uid, from_name, from_address, subject, date, seen)
         VALUES ('inbox', 1, 'Ann Lee', 'ann@example.com', 'Hi', '2026-12-01', 1),
                ('inbox', 2, 'Bob Ray', 'bob@example.com', 'Yo', '2026-12-02', 1),
                ('inbox', 3, 'Ann Lee', 'ANN@example.com', 'Again', '2026-12-03', 1)`,
      )
      .run();
    expect(databases.people().map((p) => p.ref)).toEqual([
      'me',
      'Ann Lee <ann@example.com>',
      'Bob Ray <bob@example.com>',
    ]);
    expect(databases.people('ann').map((p) => p.name)).toEqual(['Ann Lee']);
  });
});

describe('restoring a row’s version', () => {
  it('brings its links back on both sides, without links it can’t make', () => {
    const { written, back } = twoWay();
    const [dune = '', emma = ''] = bookRows;
    const [herbert = '', austen = '', dick = ''] = authorRows;
    databases.rows.setValue(dune, written.id, [herbert, dick]);
    // An agent's change saves a version of the user's links first.
    databases.rows.setValue(dune, written.id, [austen], AGENT_ORIGIN);
    const [kept] = pages.history(dune);
    pages.delete(dick);
    pages.trash.deleteForever(dick);
    changes = [];

    pages.restore(dune, kept?.id ?? 0);

    expect(valueIn(books, dune, written.id)).toEqual([herbert]);
    expect(valueIn(authors, herbert, back.id)).toEqual([dune]);
    expect(valueIn(authors, austen, back.id)).toBeUndefined();
    expect(valueIn(books, emma, written.id)).toBeUndefined();
    expect(changes).toContainEqual({ databaseId: books, rows: [dune] });
    expect(changes).toContainEqual({
      databaseId: authors,
      rows: expect.arrayContaining([herbert, austen]) as string[],
    });
    pages.flushHistory();
  });
});

/**
 * Making the 2,000 rows and linking them takes about 2.5 s alone, before
 * anything is timed, and a CI runner busy with the other checks is 3 to 5
 * times slower: the default 15 s timed it out on two PRs in a row (#1145).
 */
const AT_SCALE_TIMEOUT_MS = 30_000;

describe('at scale', () => {
  it(
    'reads and links 2,000 rows two-way within budget',
    () => {
      const { written, back } = twoWay();
      const many = databases.addRows(
        books,
        Array.from({ length: 2_000 }, (_, at) => ({
          title: `Book ${at}`,
          values: {},
          blocks: [],
        })),
        undefined,
      );
      const [herbert = '', austen = ''] = authorRows;
      // Every book links Herbert: his side lists all 2,000.
      databases.rows.setMany({
        databaseId: books,
        rowIds: many,
        propertyId: written.id,
        value: [herbert],
      });
      expect(valueIn(authors, herbert, back.id)).toHaveLength(2_000);
      expect(typicalMs(() => databases.table(books), 3)).toBeLessThan(250);
      expect(typicalMs(() => databases.table(authors), 3)).toBeLessThan(150);
      let at = 0;
      const relink = () => {
        at += 1;
        databases.rows.setMany({
          databaseId: books,
          rowIds: many.slice(0, 500),
          propertyId: written.id,
          value: at % 2 ? [austen] : [herbert],
        });
      };
      expect(typicalMs(relink, 3)).toBeLessThan(1_000);
    },
    AT_SCALE_TIMEOUT_MS,
  );
});
