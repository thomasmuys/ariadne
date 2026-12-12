import {
  DEFAULT_VIEW_SETTINGS,
  MAX_PROPERTY_CHOICES,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { PageStore } from '../../pages.ts';
import { Databases } from '../databases.ts';
import { guessType } from './csv-guess.ts';
import { toCsv } from './csv-text.ts';

/* CSV files in as new databases, and views out as CSV (#914). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
});
afterEach(() => {
  pages.flushHistory();
  database.close();
});

const BOOKS = toCsv([
  ['Book', 'Pages', 'Read', 'Shelf', 'Tags', 'Out', 'Site', 'Mail', 'Notes'],
  [
    'Dune',
    '412',
    'yes',
    'Sci-fi',
    'classic, space',
    '1965-08-01',
    'https://dune.example',
    'frank@example.com',
    'Sand',
  ],
  [
    'Emma',
    '474',
    'no',
    'Classics',
    'classic',
    '1815-12-23',
    '',
    'jane@example.com',
    'Matchmaking',
  ],
  [
    'Ubik',
    '202',
    '',
    'Sci-fi',
    'space, odd',
    '1969-05-01',
    'https://ubik.example',
    '',
    'Odd',
  ],
  [
    'Solaris',
    '204',
    'yes',
    'Sci-fi',
    'space',
    '1961-06-01 09:30 → 1961-06-02 10:00',
    '',
    '',
    'Ocean',
  ],
]);

const import_ = (
  text: string,
  types?: Parameters<Databases['importCsv']>[0]['types'],
) =>
  databases.importCsv(
    { text, title: 'Books', parentId: null, projectId: null, types },
    undefined,
  );

describe('guessing a column’s type', () => {
  it('reads numbers, ticks, dates, links, mail and options', () => {
    expect(guessType(['1', '2.5', '-3', ''])).toBe('number');
    // Codes keep their leading zeros as text.
    expect(guessType(['01234', '2000'])).toBe('text');
    expect(guessType(['yes', 'no', '', 'x'])).toBe('checkbox');
    expect(guessType(['2026-12-31', '2026-12-31 14:30'])).toBe('date');
    expect(guessType(['https://a.example', 'http://b.example'])).toBe('url');
    expect(guessType(['a@example.com', 'b@example.com'])).toBe('email');
    expect(guessType(['red', 'blue', 'red', 'blue'])).toBe('select');
    expect(guessType(['a, b', 'b', 'a', 'b, c'])).toBe('multiSelect');
    expect(guessType(['one thing', 'another thing'])).toBe('text');
    expect(guessType(['', ' '])).toBe('text');
  });
});

describe('importing a CSV', () => {
  it('previews its columns with guessed types and a few values', () => {
    const preview = databases.previewCsv(BOOKS);
    expect(preview.rows).toBe(4);
    expect(preview.leftOut).toBe(0);
    expect(preview.columns.map((c) => [c.name, c.type])).toEqual([
      ['Book', 'text'],
      ['Pages', 'number'],
      ['Read', 'checkbox'],
      ['Shelf', 'select'],
      ['Tags', 'multiSelect'],
      ['Out', 'date'],
      ['Site', 'url'],
      ['Mail', 'email'],
      ['Notes', 'text'],
    ]);
    expect(preview.columns[1]?.samples).toEqual(['412', '474', '202']);
  });

  it('imports 10,000 rows in file order and reports overflow in the preview', () => {
    const text = `Book,Pages\nFirst,42\n${'Middle,\n'.repeat(9_998)}Last,77\nExtra,1\n`;
    expect(databases.previewCsv(text)).toMatchObject({
      rows: 10_000,
      leftOut: 1,
    });
    const made = import_(text);
    expect(made.rows).toBe(10_000);
    const { rows, properties } = databases.table(made.database.id);
    expect(rows).toHaveLength(10_000);
    expect(rows[0]?.title).toBe('First');
    expect(rows.at(-1)).toMatchObject({
      title: 'Last',
      values: { [properties[0]!.id]: 77 },
    });
  });

  it('makes a database with a row per line and a property per column', () => {
    const made = import_(BOOKS);

    expect(made).toMatchObject({ rows: 4, emptied: 0 });
    expect(made.database).toMatchObject({ title: 'Books', isDatabase: true });
    const { properties, rows } = databases.table(made.database.id);
    expect(properties.map((p) => [p.name, p.type])).toEqual([
      ['Pages', 'number'],
      ['Read', 'checkbox'],
      ['Shelf', 'select'],
      ['Tags', 'multiSelect'],
      ['Out', 'date'],
      ['Site', 'url'],
      ['Mail', 'email'],
      ['Notes', 'text'],
    ]);
    const byName = new Map(properties.map((p) => [p.name, p]));
    expect(byName.get('Shelf')?.options.choices?.map((c) => c.name)).toEqual([
      'Sci-fi',
      'Classics',
    ]);
    expect(rows.map((r) => r.title)).toEqual([
      'Dune',
      'Emma',
      'Ubik',
      'Solaris',
    ]);
    const dune = rows[0]!.values;
    expect(dune[byName.get('Pages')!.id]).toBe(412);
    expect(dune[byName.get('Read')!.id]).toBe(true);
    expect(dune[byName.get('Out')!.id]).toEqual({ start: '1965-08-01' });
    expect(dune[byName.get('Tags')!.id]).toHaveLength(2);
  });

  it('takes the types chosen, leaves columns out and empties what doesn’t fit', () => {
    const made = import_(BOOKS, [
      'text',
      null,
      'text',
      'text',
      'number',
      null,
      null,
      'number',
    ]);
    const { properties, rows } = databases.table(made.database.id);
    expect(properties.map((p) => [p.name, p.type])).toEqual([
      ['Pages', 'text'],
      ['Shelf', 'text'],
      ['Tags', 'text'],
      ['Out', 'number'],
      ['Notes', 'number'],
    ]);
    // Dates and words in number columns: 4 + 4.
    expect(made.emptied).toBe(8);
    expect(rows[0]?.values[properties[0]!.id]).toBe('412');
  });

  it('keeps decimals as written and long text as far as a property holds', () => {
    const made = import_(
      toCsv([
        ['Item', 'Weight', 'Notes'],
        ['Salt', '0.125', 'x'.repeat(3000)],
        ['Flour', '1.234', 'short'],
      ]),
    );
    const { properties, rows } = databases.table(made.database.id);
    expect(made.emptied).toBe(0);
    expect(rows.map((r) => r.values[properties[0]!.id])).toEqual([
      0.125, 1.234,
    ]);
    expect(rows[0]?.values[properties[1]!.id]).toHaveLength(2000);
    const out = databases.exportCsv({ databaseId: made.database.id }).text;
    expect(out).toContain('Salt,0.125,');
    expect(out).toContain('Flour,1.234,short');
  });

  it('refuses an empty file, and a database as the parent', () => {
    expect(() => databases.previewCsv('\r\n\r\n')).toThrow(
      'This file is empty.',
    );
    const books = import_(BOOKS).database.id;
    expect(() =>
      databases.importCsv(
        { text: BOOKS, title: 'Inside', parentId: books, projectId: null },
        undefined,
      ),
    ).toThrow('A CSV file becomes a database of its own');
  });

  it('refuses types that don’t match the columns, and adds nothing', () => {
    expect(() => import_(BOOKS, ['text'])).toThrow(
      'This file has 8 columns after the title',
    );
    expect(pages.list()).toEqual([]);
  });

  it('names blank and repeated headers, and keeps a property’s most options', () => {
    const lines = [['', 'Kind', 'kind']];
    for (let i = 0; i < MAX_PROPERTY_CHOICES + 5; i++) {
      lines.push([`Row ${i}`, `k${i}`, 'same']);
    }
    const made = import_(toCsv(lines), ['select', 'select']);
    const { properties } = databases.table(made.database.id);
    expect(properties.map((p) => p.name)).toEqual(['Kind', 'kind 2']);
    expect(properties[0]?.options.choices).toHaveLength(MAX_PROPERTY_CHOICES);
    expect(made.emptied).toBe(5);
  });
});

describe('exporting CSV', () => {
  it('reads back as it was written', () => {
    const made = import_(BOOKS);
    const out = databases.exportCsv({ databaseId: made.database.id });
    expect(out.fileName).toBe('Books.csv');

    const again = import_(out.text);
    const before = databases.table(made.database.id);
    const after = databases.table(again.database.id);
    expect(again.emptied).toBe(0);
    expect(after.properties.map((p) => [p.name, p.type])).toEqual(
      before.properties.map((p) => [p.name, p.type]),
    );
    const csv = (id: string) => databases.exportCsv({ databaseId: id }).text;
    expect(csv(again.database.id)).toBe(csv(made.database.id));
  });

  it('writes a view’s rows in its order, with its shown columns', () => {
    const made = import_(BOOKS);
    const id = made.database.id;
    const byName = new Map(
      databases.table(id).properties.map((p) => [p.name, p]),
    );
    const view = databases.views.create(id, {
      name: 'Short: reads',
      settings: {
        ...DEFAULT_VIEW_SETTINGS,
        filter: {
          join: 'and',
          items: [
            {
              property: byName.get('Pages')!.id,
              operator: 'less_than',
              value: 450,
            },
          ],
        },
        sorts: [{ property: byName.get('Pages')!.id, direction: 'ascending' }],
        order: [byName.get('Notes')!.id, byName.get('Pages')!.id],
        hidden: [...byName.values()]
          .filter((p) => !['Notes', 'Pages'].includes(p.name))
          .map((p) => p.id),
      },
    });

    const out = databases.exportCsv({ databaseId: id, viewId: view.id });

    expect(out.fileName).toBe('Books - Short reads.csv');
    expect(out.text).toBe(
      'Title,Notes,Pages\r\nUbik,Odd,202\r\nSolaris,Ocean,204\r\nDune,Sand,412\r\n',
    );
  });
});
