import type { Property, PropertyType, PropertyValue } from '@ariadne/contracts';
import type { Databases } from '../../databases/databases.ts';
import type { PageStore } from '../../pages.ts';
import { SEEDED } from '../sizes.ts';
import { wordAt } from './words.ts';

/*
 * A big database for the speed checks (#995): `rows` rows with values in
 * `properties` properties: of every type people set, cycled, all through
 * the stores, as a bulk edit sets them (#998), and the last three a
 * relation from each row to three others with a rollup over it (#1140)
 * and a formula (#913).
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
  // Three of them link the rows, once there is a number to roll up.
  const linked = properties > TYPES.indexOf('number') + 3;
  const typed = linked ? properties - 3 : properties;
  const added = Array.from({ length: typed }, (_, at) => {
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
  if (linked) linkRows(databases, id, ids, added);
  return id;
}

/**
 * Links each row to the next three through a relation to the database
 * itself, rolled up as a sum (#1140), and a formula over it (#913): every
 * read works the rollups and formulas out, and every change tells the
 * rows linking the changed ones.
 */
function linkRows(
  databases: Databases,
  id: string,
  ids: readonly string[],
  added: readonly Property[],
): void {
  const number = added.find((p) => p.type === 'number');
  if (!number || ids.length === 0) return;
  const related = databases.rows.addProperty(id, {
    name: 'Related',
    type: 'relation',
    relation: { to: 'database', databaseId: id },
  });
  databases.rows.setValues(
    ids.map((rowId, at) => ({
      rowId,
      values: {
        [related.id]: [1, 2, 3].map(
          (step) => ids[(at + step) % ids.length] ?? rowId,
        ),
      },
    })),
  );
  databases.rows.addProperty(id, {
    name: 'Related total',
    type: 'rollup',
    rollup: { relationId: related.id, propertyId: number.id, function: 'sum' },
  });
  // A formula over the row's own number, its title and the rollup (#913):
  // every read works it out too.
  databases.rows.addProperty(id, {
    name: 'Score',
    type: 'formula',
    formula: `if(prop("Related total") > prop("${number.name}"), round(prop("Related total") / 3, 1), length(prop("Title")))`,
  });
}
