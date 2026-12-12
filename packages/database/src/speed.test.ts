import type {
  DatabaseQuery,
  DatabaseRow,
  Property,
  PropertyType,
  PropertyValue,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { typicalMs } from '../../../test-fixtures/timing.ts';
import { calculate, calculationsFor } from './calculate.ts';
import { computeFormulas, formulaResults } from './formula/formulas.ts';
import { queryRows, type RowSource } from './query.ts';

/*
 * The rules over the 5,000-row database with 20 properties the issue asks
 * for (#995): a view filters, sorts, searches and totals it on every
 * change, so each must take a small part of a frame's worth of work. The
 * budgets are several times what they take on a 4-core container.
 */

const ROWS = 5_000;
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
const WORDS = ['harbour', 'lantern', 'forest', 'castle', 'quest', 'camera'];

const properties: Property[] = Array.from({ length: 20 }, (_, at) => ({
  id: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
  databaseId: '00000000-0000-4000-8000-999999999999',
  name: `Property ${at + 1}`,
  type: TYPES[at % TYPES.length] ?? 'text',
  options: {
    choices: WORDS.map((name, index) => ({ id: `c${index}`, name })),
  },
}));

function valueAt(type: PropertyType, at: number): PropertyValue {
  const word = WORDS[at % WORDS.length] ?? '';
  switch (type) {
    case 'number':
      return (at * 37) % 1_000;
    case 'select':
    case 'status':
      return `c${at % WORDS.length}`;
    case 'multiSelect':
      return [`c${at % 3}`, `c${3 + (at % 3)}`];
    case 'date':
      return {
        start: `2026-${String(1 + (at % 12)).padStart(2, '0')}-1${at % 10}`,
      };
    case 'checkbox':
      return at % 3 === 0;
    default:
      return `${word} ${at} notes`;
  }
}

const rows: DatabaseRow[] = Array.from({ length: ROWS }, (_, at) => ({
  id: `10000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
  title: `${WORDS[at % WORDS.length]} ${at}`,
  values: Object.fromEntries(
    properties.map((p) => [p.id, valueAt(p.type, at)] as const),
  ),
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-11T12:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
}));

const source: RowSource = { properties, rows };
const [text, number, select, , status, date] = properties.map((p) => p.id);

describe('the rules over 5,000 rows of 20 properties', () => {
  it('filters, sorts and searches them in time', () => {
    const query: DatabaseQuery = {
      filter: {
        join: 'or',
        items: [
          { property: number ?? '', operator: 'greater_than', value: 500 },
          {
            join: 'and',
            conditions: [
              { property: text ?? '', operator: 'contains', value: 'notes' },
              { property: date ?? '', operator: 'before', value: '2026-06-01' },
            ],
          },
        ],
      },
      sorts: [
        { property: status ?? '', direction: 'ascending' },
        { property: select ?? '', direction: 'descending' },
        { property: 'title', direction: 'ascending' },
      ],
      search: 'lantern',
    };
    const found = queryRows(source, query, { now: '2026-12-11' });
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThan(ROWS);
    expect(typicalMs(() => queryRows(source, query))).toBeLessThan(150);
  });

  it('totals every calculation of every column in time', () => {
    const all = () => {
      for (const property of properties) {
        for (const calculation of calculationsFor(property.type)) {
          calculate(rows, property, calculation);
        }
      }
    };
    expect(typicalMs(all)).toBeLessThan(400);
  });
});

describe('formulas over 5,000 rows', () => {
  const formulas: Property[] = [
    ['Total', 'prop("Property 2") * 1.21 + length(prop("Property 1"))'],
    [
      'Soon',
      'dateBetween(dateAdd(prop("Property 6"), 1, "months"), today(), "days")',
    ],
    [
      'Label',
      'if(prop("Property 7"), upper(prop("Property 3")), "none") + " " + format(prop("Total"))',
    ],
  ].map(([name = '', expression = ''], at) => ({
    id: `20000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
    databaseId: '00000000-0000-4000-8000-999999999999',
    name,
    type: 'formula',
    options: { formula: { expression } },
  }));
  const all = [...properties, ...formulas];
  const results = formulaResults(all);
  const read = all.map((p) => {
    const found = results.get(p.id);
    const set = p.options.formula;
    return set && found && 'result' in found
      ? { ...p, options: { formula: { ...set, result: found.result } } }
      : p;
  });

  it('works them out, filters and sorts by them in time (#913)', () => {
    const fresh = () =>
      rows.map((row) => ({ ...row, values: { ...row.values } }));
    const worked = fresh();
    computeFormulas(read, worked);
    expect(worked[1]?.values[formulas[0]?.id ?? '']).toBeTypeOf('number');
    expect(typicalMs(() => computeFormulas(read, fresh()))).toBeLessThan(150);
    const query: DatabaseQuery = {
      filter: {
        join: 'and',
        items: [
          {
            property: formulas[0]?.id ?? '',
            operator: 'greater_than',
            value: 100,
          },
        ],
      },
      sorts: [{ property: formulas[1]?.id ?? '', direction: 'descending' }],
    };
    const source = { properties: read, rows: worked };
    expect(queryRows(source, query).length).toBeGreaterThan(0);
    expect(typicalMs(() => queryRows(source, query))).toBeLessThan(100);
  });
});
