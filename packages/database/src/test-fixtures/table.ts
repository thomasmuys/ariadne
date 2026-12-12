import type {
  DatabaseRow,
  Property,
  PropertyType,
  RowValues,
} from '@ariadne/contracts';
import type { RowSource } from '../query.ts';

/*
 * A small database of every property type, for the engine's tests: four
 * books with values worked out by hand.
 */

const DB = '00000000-0000-4000-8000-000000000000';
let made = 0;

function property(
  name: string,
  type: PropertyType,
  options: Property['options'] = {},
): Property {
  made += 1;
  const id = `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`;
  return { id, databaseId: DB, name, type, options };
}

export const P = {
  notes: property('Notes', 'text'),
  pages: property('Pages', 'number', { numberFormat: 'comma' }),
  price: property('Price', 'number', {
    numberFormat: 'currency',
    currency: 'EUR',
  }),
  genre: property('Genre', 'select', {
    choices: [
      { id: 'novel', name: 'Novel' },
      { id: 'essay', name: 'Essay' },
      { id: 'poems', name: 'Poems' },
    ],
  }),
  stage: property('Stage', 'status', {
    choices: [
      { id: 'want', name: 'Want', group: 'todo' },
      { id: 'reading', name: 'Reading', group: 'doing' },
      { id: 'read', name: 'Read', group: 'done' },
    ],
  }),
  tags: property('Tags', 'multiSelect', {
    choices: [
      { id: 'gift', name: 'Gift' },
      { id: 'french', name: 'French' },
      { id: 'long', name: 'Long' },
    ],
  }),
  read: property('Read on', 'date'),
  owned: property('Owned', 'checkbox'),
  link: property('Link', 'url'),
  mail: property('Mail', 'email'),
  phone: property('Phone', 'phone'),
  authors: property('Authors', 'relation', { relation: { to: 'pages' } }),
  who: property('Who', 'person'),
  created: property('Created', 'createdTime'),
  edited: property('Edited', 'editedTime'),
  createdBy: property('Created by', 'createdBy'),
  editedBy: property('Edited by', 'editedBy'),
  id: property('ID', 'id', { idPrefix: 'BK' }),
};

const properties = Object.values(P);

/** Pages the books' Authors link. */
export const AUTHOR = {
  frank: '20000000-0000-4000-8000-000000000001',
  michel: '20000000-0000-4000-8000-000000000002',
};

/**
 * Noon on December `day` on this computer, as an ISO time: rows' times are
 * read as local days, so the worked days hold in any time zone.
 */
const localNoon = (day: number) => new Date(2026, 11, day, 12).toISOString();

function row(
  n: number,
  title: string,
  values: RowValues,
  extra: Partial<DatabaseRow> = {},
): DatabaseRow {
  return {
    id: `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title,
    values: { [P.id.id]: n, ...values },
    createdAt: localNoon(n),
    updatedAt: localNoon(10 + n),
    createdBy: 'user',
    editedBy: 'user',
    ...extra,
  };
}

/** The books, in the database's order. */
export const BOOKS = {
  dune: row(1, 'Dune', {
    [P.notes.id]: 'Sand and spice',
    [P.pages.id]: 412,
    [P.price.id]: 12.5,
    [P.genre.id]: 'novel',
    [P.stage.id]: 'read',
    [P.tags.id]: ['gift', 'long'],
    [P.read.id]: { start: '2026-12-01', end: '2026-12-05' },
    [P.owned.id]: true,
    [P.link.id]: 'https://example.com/dune',
    [P.mail.id]: 'frank@example.com',
    [P.phone.id]: '+32 470 12 34 56',
    [P.authors.id]: [AUTHOR.frank],
    [P.who.id]: ['me'],
  }),
  essays: row(
    2,
    'Essais',
    {
      [P.notes.id]: 'Montaigne',
      [P.pages.id]: 1200,
      [P.genre.id]: 'essay',
      [P.stage.id]: 'reading',
      [P.tags.id]: ['french', 'long'],
      [P.read.id]: { start: '2026-12-10T09:30' },
      [P.authors.id]: [AUTHOR.michel, AUTHOR.frank],
      [P.who.id]: ['Zoe Ray <zoe@example.com>', 'me'],
    },
    { createdBy: 'ai', editedBy: 'agent' },
  ),
  odes: row(
    3,
    'odes',
    {
      [P.pages.id]: 88,
      [P.price.id]: 7.5,
      [P.genre.id]: 'poems',
      [P.tags.id]: [],
      [P.owned.id]: false,
      [P.who.id]: ['Ann Lee <ann@example.com>'],
    },
    { editedBy: 'ai' },
  ),
  blank: row(4, '  ', {}),
};

export const BOOK_LIST = Object.values(BOOKS);

export const TABLE: RowSource = { properties, rows: BOOK_LIST };

/** The titles of `rows`, to compare with a worked answer. */
export const titles = (rows: readonly DatabaseRow[]) =>
  rows.map((each) => each.title);
