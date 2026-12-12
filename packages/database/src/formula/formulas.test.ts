import type { DatabaseRow, Property } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { calculate } from '../calculate.ts';
import { fieldOf } from '../fields.ts';
import { groupRows, groupsBy } from '../groups.ts';
import { operatorsFor } from '../operators.ts';
import { queryRows } from '../query.ts';
import { BOOK_LIST, BOOKS, P, titles } from '../test-fixtures/table.ts';
import { check, MAX_STEPS, StepLimit, type RowRun } from './compile.ts';
import {
  checkFormula,
  compileFormulas,
  computeFormulas,
  formulaResults,
  renameInFormula,
} from './formulas.ts';
import { MAX_DEPTH, parseFormula } from './syntax.ts';

/* Formulas (#913): the language, its checks, and how views read them. */

const DB = P.notes.databaseId;
const NOW = new Date(2026, 11, 12, 9, 30);
let made = 0;

function formula(name: string, expression: string): Property {
  made += 1;
  return {
    id: `30000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
    databaseId: DB,
    name,
    type: 'formula',
    options: { formula: { expression } },
  };
}

const own = Object.values(P);

/** Each book's value of `expression`, in the books' order. */
function values(expression: string, extra: Property[] = []): unknown[] {
  const f = formula('F', expression);
  const properties = [...own, ...extra, f];
  const problem = checkFormula(properties, expression, f.id);
  if ('problem' in problem) throw new Error(problem.problem);
  const rows = BOOK_LIST.map((row) => ({ ...row, values: { ...row.values } }));
  computeFormulas(properties, rows, NOW);
  return rows.map((row) => row.values[f.id]);
}

/** The mistake `expression` has, in words. */
function problem(expression: string, extra: Property[] = []): string {
  const found = checkFormula([...own, ...extra], expression);
  return 'problem' in found ? found.problem : `no problem: ${found.type}`;
}

describe('formula arithmetic', () => {
  it('follows the usual order of operations', () => {
    expect(values('1 + 2 * 3 ^ 2')[0]).toBe(19);
    expect(values('(1 + 2) * 3')[0]).toBe(9);
    expect(values('2 ^ 3 ^ 2')[0]).toBe(512);
    expect(values('-2 ^ 2')[0]).toBe(-4);
    expect(values('10 / 4 - .5')[0]).toBe(2);
    expect(values('7 % 3')[0]).toBe(1);
  });

  it('gives nothing for a sum it cannot make', () => {
    expect(values('1 / 0')[0]).toBeUndefined();
    expect(values('sqrt(-1)')[0]).toBeUndefined();
    expect(values('pow(10, 400)')[0]).toBeUndefined();
  });

  it('reads plain numbers from text, and nothing else', () => {
    expect(values('toNumber(" 12.5 ")')[0]).toBe(12.5);
    expect(values('toNumber("1,5")')[0]).toBe(1.5);
    for (const text of ['1,000', '0x1F', '1e3', '12 apples']) {
      expect(values(`toNumber("${text}")`)[0]).toBeUndefined();
    }
  });

  it('reads numbers from the row, empty where the row has none', () => {
    expect(values('prop("Price") * prop("Pages")')).toEqual([
      5150,
      undefined,
      660,
      undefined,
    ]);
    expect(values('round(prop("Price") / 3, 2)')).toEqual([
      4.17,
      undefined,
      2.5,
      undefined,
    ]);
    expect(values('sum(prop("Price"), 1)')).toEqual([13.5, 1, 8.5, 1]);
  });
});

describe('formula text and logic', () => {
  it('joins words and reads options by name', () => {
    expect(values('prop("Title") + " (" + prop("Genre") + ")"')).toEqual([
      'Dune (Novel)',
      'Essais (Essay)',
      'odes (Poems)',
      ' ()',
    ]);
    expect(values('prop("Tags")')).toEqual([
      'Gift, Long',
      'French, Long',
      undefined,
      undefined,
    ]);
    expect(values('upper(slice(prop("Title"), 0, 2))')[0]).toBe('DU');
    expect(values('replace(prop("Notes"), "a", "o")')[0]).toBe(
      'Sond ond spice',
    );
    expect(values('length(prop("Notes"))')).toEqual([14, 9, 0, 0]);
  });

  it('tests and chooses', () => {
    expect(values('if(prop("Pages") > 500, "Long", "Short")')).toEqual([
      'Short',
      'Long',
      'Short',
      'Short',
    ]);
    expect(values('prop("Owned") and prop("Pages") > 100')).toEqual([
      true,
      undefined,
      undefined,
      undefined,
    ]);
    expect(values('prop("Genre") == "Novel" or empty(prop("Price"))')).toEqual([
      true,
      true,
      undefined,
      true,
    ]);
    expect(values('not prop("Owned") ? 1 : 2')).toEqual([2, 1, 1, 1]);
    expect(values('contains(prop("Created by"), "assist")')[1]).toBe(true);
  });

  it('reads only the side of an if it needs', () => {
    expect(values('if(true, 1, 1 / 0)')[0]).toBe(1);
  });
});

describe('formula dates', () => {
  it('counts and moves dates on the calendar', () => {
    expect(
      values(
        'dateBetween(end(prop("Read on")), start(prop("Read on")), "days")',
      ),
    ).toEqual([4, 0, undefined, undefined]);
    expect(values('dateAdd(prop("Read on"), 1, "month")')).toEqual([
      { start: '2027-01-01', end: '2027-01-05' },
      { start: '2027-01-10T09:30' },
      undefined,
      undefined,
    ]);
    expect(
      values('dateSubtract(parseDate("2026-03-31"), 1, "months")')[0],
    ).toEqual({
      start: '2026-02-28',
    });
    expect(values('dateAdd(today(), 2, "hours")')[0]).toEqual({
      start: '2026-12-12T02:00',
    });
    expect(
      values('dateBetween(parseDate("2027-12-11"), today(), "years")')[0],
    ).toBe(0);
    expect(
      values('dateBetween(parseDate("2026-01-12"), today(), "months")')[0],
    ).toBe(-11);
    // The years 0 to 99 stay themselves, not 1900 to 1999.
    expect(values('dateAdd(parseDate("0050-01-01"), 1, "days")')[0]).toEqual({
      start: '0050-01-02',
    });
  });

  it('reads the parts of a date and the row’s times', () => {
    expect(
      values('year(prop("Created")) * 100 + day(prop("Created"))'),
    ).toEqual([202601, 202602, 202603, 202604]);
    expect(values('weekday(today())')[0]).toBe(6);
    expect(values('now()')[0]).toEqual({ start: '2026-12-12T09:30' });
    expect(values('format(today())')[0]).toBe('2026-12-12');
    expect(values('parseDate("2026-02-30")')[0]).toBeUndefined();
  });
});

describe('formulas reading other formulas and rollups', () => {
  it('works them out in the order they read each other', () => {
    const total = formula('Total', 'prop("Net") * 2');
    const net = formula('Net', 'prop("Price") + 1');
    const properties = [...own, total, net];
    const rows: DatabaseRow[] = [
      { ...BOOKS.dune, values: { ...BOOKS.dune.values } },
    ];
    computeFormulas(properties, rows, NOW);
    expect(rows[0]?.values[total.id]).toBe(27);
    expect(formulaResults(properties).get(total.id)).toEqual({
      result: { type: 'number' },
    });
  });

  it('refuses a loop and a formula with a mistake of its own', () => {
    const a = formula('A', 'prop("B") + 1');
    const b = formula('B', 'prop("A") + 1');
    const broken = formula('Broken', 'prop(');
    const reader = formula('Reader', 'prop("Broken")');
    const looped = formula('Looped', 'prop("A")');
    const results = formulaResults([...own, a, b, broken, reader, looped]);
    expect(results.get(a.id)).toEqual({
      problem: 'B reads this formula back, so neither can be worked out.',
    });
    expect(results.get(b.id)).toEqual({
      problem: 'A reads this formula back, so neither can be worked out.',
    });
    expect(results.get(reader.id)).toEqual({
      problem: 'Broken has a mistake of its own: fix it first.',
    });
    expect(results.get(looped.id)).toEqual({
      problem: 'A has a mistake of its own: fix it first.',
    });
    const rows = [
      { ...BOOKS.dune, values: { ...BOOKS.dune.values, [a.id]: 3 } },
    ];
    computeFormulas([...own, a, b], rows, NOW);
    expect(rows[0]?.values[a.id]).toBeUndefined();
  });

  it('reads a rollup as what it comes to', () => {
    const rollup: Property = {
      id: '30000000-0000-4000-8000-999999999999',
      databaseId: DB,
      name: 'Spent',
      type: 'rollup',
      options: {
        rollup: {
          relationId: P.authors.id,
          propertyId: 'title',
          function: 'count',
          result: { type: 'number' },
        },
      },
    };
    const rows = [
      { ...BOOKS.dune, values: { ...BOOKS.dune.values, [rollup.id]: 3 } },
    ];
    const f = formula('Twice', 'prop("Spent") * 2');
    computeFormulas([...own, rollup, f], rows, NOW);
    expect(rows[0]?.values[f.id]).toBe(6);
  });
});

describe('formula mistakes in plain words', () => {
  it('says what is wrong and offers the near name', () => {
    expect(problem('prop("Prise")')).toBe(
      'This database has no property “Prise”. Did you mean Price?',
    );
    expect(problem('rond(1)')).toBe(
      'There is no function rond. Did you mean round?',
    );
    expect(problem('round(prop("Notes"))')).toBe(
      'In round(number, places), number should be a number, not text.',
    );
    expect(problem('round()')).toBe(
      'round takes 1 to 2 parts, not 0: round(number, places).',
    );
    expect(problem('if(prop("Owned"), 1, "no")')).toContain(
      'An if must give the same kind either way, not a number and text.',
    );
    expect(problem('prop("Price") - prop("Read on")')).toContain('dateAdd');
    expect(problem('prop("Read on") - prop("Read on")')).toContain(
      'dateBetween',
    );
    expect(problem('dateAdd(today(), 1, "fortnights")')).toContain(
      'is no unit',
    );
    expect(problem('prop("Price") = 1')).toBe(
      'Compare with == (two equals signs).',
    );
    expect(problem('1 < 2 < 3')).toContain('Compare two things at a time');
    expect(problem('"open')).toBe('A text is missing its closing quote (").');
    expect(problem('round(1')).toBe(
      'The round( opened at character 1 is missing its closing “)”.',
    );
    expect(problem('1 2')).toContain('didn’t expect'.replace('’', "'"));
    expect(problem('Price')).toBe(
      'Price needs brackets: Price(…). To read a property, write prop("Price").',
    );
    expect(problem('prop("Authors")')).toBe(
      'A formula can’t read Authors, a Relation, yet. Add a rollup over it and read that.',
    );
    expect(problem('1 # 2')).toBe("A formula can't use “#” here.");
    expect(problem('')).toContain('Write a formula');
  });

  it('says where the mistake is', () => {
    const found = checkFormula(own, '1 + prop("Nope")');
    expect(found).toMatchObject({ at: 4 });
  });

  it('gives the type of what works', () => {
    expect(checkFormula(own, 'prop("Owned")')).toEqual({ type: 'checkbox' });
    expect(checkFormula(own, 'today()')).toEqual({ type: 'date' });
    expect(checkFormula(own, 'format(1)')).toEqual({ type: 'text' });
  });
});

describe('formulas over untrusted words', () => {
  it('caps the length and the nesting', () => {
    expect(problem('1+'.repeat(1_000) + '1')).toContain(
      'at most 2,000 characters',
    );
    expect(
      problem('('.repeat(MAX_DEPTH + 5) + '1' + ')'.repeat(MAX_DEPTH + 5)),
    ).toContain('nests more than');
    expect(problem('not '.repeat(400) + 'true')).toContain('nests more than');
    expect(problem('-'.repeat(1_000) + '1')).toContain('nests more than');
  });

  it('reads any jumble of symbols without hanging', () => {
    const pieces = [
      '(',
      ')',
      '"',
      ',',
      'prop',
      'if',
      '1',
      '+',
      '?',
      ':',
      '!',
      'and',
      ' ',
      '\\',
      '.',
      "'",
    ];
    let seed = 7;
    for (let round = 0; round < 300; round += 1) {
      let text = '';
      while (text.length < 300) {
        seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
        text += pieces[seed % pieces.length];
      }
      expect(() => {
        try {
          parseFormula(text);
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'FormulaError')
            throw error;
        }
      }).not.toThrow();
    }
  });

  // 2,000 characters make at most about 1,000 parts, so no formula reaches
  // the limit today; the run starts next to it to show it holds.
  it('stops a run that takes too many steps', () => {
    const checked = check(parseFormula('1 + 1'), {
      read: () => ({ type: 'number', run: () => 1 }),
    });
    const run: RowRun = {
      row: BOOKS.dune,
      context: { now: '2026-12-12T09:30' },
      steps: MAX_STEPS - 1,
      formula: () => null,
    };
    expect(() => checked.run(run)).toThrow(StepLimit);
  });
});

describe('renaming a property a formula reads', () => {
  it('changes prop("…") and nothing else', () => {
    expect(
      renameInFormula(
        'prop("Price") + prop( "price" ) + "Price"',
        'Price',
        'Cost "€"',
      ),
    ).toBe('prop("Cost \\"€\\"") + prop( "Cost \\"€\\"" ) + "Price"');
    expect(renameInFormula('prop("Price', 'Price', 'Cost')).toBe('prop("Price');
    expect(renameInFormula('1 # 2', 'Price', 'Cost')).toBe('1 # 2');
  });
});

describe('views over formulas', () => {
  const total = formula('Total', 'prop("Price") * 2');
  const long = formula('Long', 'prop("Pages") > 500');
  const due = formula('Due', 'dateAdd(prop("Read on"), 7, "days")');
  const set = [total, long, due];
  const results = formulaResults([...own, ...set]);
  const properties = [...own, ...set].map((p) => {
    const found = results.get(p.id);
    return found && 'result' in found
      ? {
          ...p,
          options: {
            ...p.options,
            formula: {
              expression: p.options.formula?.expression ?? '',
              result: found.result,
            },
          },
        }
      : p;
  });
  const rows = BOOK_LIST.map((row) => ({ ...row, values: { ...row.values } }));
  computeFormulas(properties, rows, NOW);

  it('filter, sort and total them as what they come to', () => {
    const field = fieldOf(properties, total.id);
    expect(field?.type).toBe('number');
    expect(operatorsFor('formula')).toContain('contains');
    expect(
      titles(
        queryRows(
          { properties, rows },
          {
            filter: {
              join: 'and',
              items: [
                { property: total.id, operator: 'greater_than', value: 20 },
              ],
            },
          },
        ),
      ),
    ).toEqual(['Dune']);
    expect(
      titles(
        queryRows(
          { properties, rows },
          { sorts: [{ property: total.id, direction: 'ascending' }] },
        ),
      ),
    ).toEqual(['odes', 'Dune', 'Essais', '  ']);
    expect(field && calculate(rows, field, 'sum').value).toBe(40);
  });

  it('group them by a tick or a date', () => {
    const byLong = properties.find((p) => p.id === long.id);
    const byDue = properties.find((p) => p.id === due.id);
    const byTotal = properties.find((p) => p.id === total.id);
    expect(byLong && groupsBy(byLong)).toBe(true);
    expect(byDue && groupsBy(byDue)).toBe(true);
    expect(byTotal && groupsBy(byTotal)).toBe(false);
    const groups = byLong
      ? groupRows(rows, byLong, { dates: 'month' }).map((g) => [
          g.name,
          titles(g.rows),
        ])
      : [];
    expect(groups).toEqual([
      ['Not ticked', ['Dune', 'odes', '  ']],
      ['Ticked', ['Essais']],
    ]);
  });

  it('show nothing for a formula with a mistake', () => {
    const broken = formula('Broken', 'prop("Nope")');
    const withValue: DatabaseRow[] = [
      {
        ...BOOKS.dune,
        values: { ...BOOKS.dune.values, [broken.id]: 1 },
      },
    ];
    computeFormulas([...own, broken], withValue, NOW);
    expect(withValue[0]?.values[broken.id]).toBeUndefined();
    expect(
      compileFormulas([...own, broken]).problems.get(broken.id)?.message,
    ).toContain('no property “Nope”');
  });
});
