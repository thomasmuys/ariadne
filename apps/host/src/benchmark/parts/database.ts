import type { Property, PropertyType, PropertyValue } from '@ariadne/contracts';
import type { Databases } from '../../databases/databases.ts';
import type { PageStore } from '../../pages.ts';
import { SEEDED } from '../sizes.ts';
import { wordAt } from './words.ts';

/*
 * A big database for the speed checks (#995): `rows` rows with values in
 * `properties` properties of every type people set, cycled, all through
 * the stores, as a bulk edit sets them (#998).
 */

/** The title the speed checks find the database by. */
export const BIG_DATABASE = SEEDED.database;

const TYPES: PropertyType[] = [
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'phone',
];

/** Options of the select, multi-select and status properties. */
const OPTIONS = Array.from({ length: 12 }, (_, at) => wordAt(at));

/** Row `at`'s value for `property`, with options by their ids. */
function valueAt(property: Property, at: number): PropertyValue {
  const ids = (property.options.choices ?? []).map((choice) => choice.id);
  const day = String(1 + (at % 28)).padStart(2, '0');
  switch (property.type) {
    case 'number':
      return (at * 37) % 1_000;
    case 'select':
      return ids[at % ids.length] ?? '';
    case 'status':
      return ids[at % 3] ?? '';
    case 'multiSelect':
      return [ids[at % 7] ?? '', ids[7 + (at % 5)] ?? ''];
    case 'date':
      return { start: `2026-${String(1 + (at % 12)).padStart(2, '0')}-${day}` };
    case 'checkbox':
      return at % 3 === 0;
    case 'url':
      return `https://example.com/${wordAt(at)}/${at}`;
    case 'email':
      return `${wordAt(at)}.${at}@example.com`;
    case 'phone':
      return `+32 470 ${String(at).padStart(6, '0')}`;
    default:
      return `${wordAt(at)} notes on ${wordAt(at + 3)} and ${wordAt(at + 11)}`;
  }
}

/** Seeds the database at the top level; returns its id. */
export function seedDatabase(
  { pages, databases }: { pages: PageStore; databases: Databases },
  { rows, properties }: { rows: number; properties: number },
): string {
  const id = pages.create(null, BIG_DATABASE).id;
  pages.setDatabase(id, true);
  const added = Array.from({ length: properties }, (_, at) => {
    const type = TYPES[at % TYPES.length] ?? 'text';
    const choices = type === 'status' ? OPTIONS.slice(0, 3) : OPTIONS;
    return databases.rows.addProperty(id, {
      name: `Property ${at + 1}`,
      type,
      choices: ['select', 'multiSelect', 'status'].includes(type)
        ? choices
        : [],
    });
  });
  const ids = databases.addRows(
    id,
    Array.from({ length: rows }, (_, at) => ({
      title: `${wordAt(at)} ${at + 1}`,
      values: {},
      blocks: [],
    })),
    undefined,
  );
  databases.rows.setValues(
    ids.map((rowId, at) => ({
      rowId,
      values: Object.fromEntries(
        added.map((property) => [property.id, valueAt(property, at)]),
      ),
    })),
  );
  return id;
}
