import { describe, expect, it } from 'vitest';
import type { Property } from './databases.ts';
import {
  chosen,
  formatNumber,
  isEmptyValue,
  nextChoiceColor,
  parseNumber,
  parsePropertyText,
  parseTime,
  propertyValueProblem,
  propertyValueText,
} from './property-values.ts';

const RED = '0b7f2f9e-3c0e-4f3b-9d43-0b5c6f6a1a01';
const BLUE = '0b7f2f9e-3c0e-4f3b-9d43-0b5c6f6a1a02';

const property = (
  type: Property['type'],
  options: Property['options'] = {},
): Pick<Property, 'name' | 'type' | 'options'> => ({
  name: 'Field',
  type,
  options,
});
const colours = property('multiSelect', {
  choices: [
    { id: RED, name: 'Red', color: 'red' },
    { id: BLUE, name: 'Blue', color: 'blue' },
  ],
});

describe('propertyValueProblem', () => {
  it('takes each type its own kind of value', () => {
    expect(propertyValueProblem(property('text'), 'Soup')).toBeUndefined();
    expect(propertyValueProblem(property('number'), 4.5)).toBeUndefined();
    expect(propertyValueProblem(property('checkbox'), true)).toBeUndefined();
    expect(propertyValueProblem(colours, [BLUE, RED])).toBeUndefined();
    expect(
      propertyValueProblem(property('url'), 'https://example.com/a?b'),
    ).toBeUndefined();
    expect(
      propertyValueProblem(property('email'), 'ada@example.com'),
    ).toBeUndefined();
    expect(
      propertyValueProblem(property('phone'), '+32 (0)2 123 45 67'),
    ).toBeUndefined();
    expect(
      propertyValueProblem(property('date'), {
        start: '2026-12-11T09:00',
        end: '2026-12-11T17:30',
      }),
    ).toBeUndefined();
  });

  it('takes times only as two-digit hours and minutes', () => {
    const date = property('date');
    for (const start of [
      '2026-12-11T:',
      '2026-12-11T9:5',
      '2026-12-11T-1:-5',
      '2026-12-11T14:30:99',
      '2026-12-11T24:00',
    ]) {
      expect(propertyValueProblem(date, { start })).toBeDefined();
    }
    expect(
      propertyValueProblem(date, { start: '2026-12-11T23:59' }),
    ).toBeUndefined();
  });

  it('refuses values of the wrong kind', () => {
    expect(propertyValueProblem(property('number'), '4')).toBe(
      'Field takes a number.',
    );
    expect(propertyValueProblem(property('number'), Infinity)).toBe(
      'Field takes a number.',
    );
    expect(propertyValueProblem(property('checkbox'), 1)).toBe(
      'Field is ticked or not.',
    );
    expect(propertyValueProblem(property('text'), 4)).toBe('Field takes text.');
    expect(propertyValueProblem(property('url'), 'javascript:alert(1)')).toBe(
      'Field takes a web address starting with https://.',
    );
    expect(propertyValueProblem(property('email'), 'ada')).toBe(
      'Field takes an email address like name@example.com.',
    );
    expect(propertyValueProblem(property('phone'), 'call me')).toBe(
      'Field takes a phone number.',
    );
  });

  it('takes only the property’s own options, each once', () => {
    const select = property('select', colours.options);
    expect(propertyValueProblem(select, RED)).toBeUndefined();
    expect(propertyValueProblem(select, 'green')).toBe(
      'Field has no such option.',
    );
    expect(propertyValueProblem(colours, [RED, RED])).toBe(
      'Field has an option twice.',
    );
    expect(propertyValueProblem(colours, RED)).toBe('Field takes options.');
  });

  it('takes real days, both ends with or without a time, in order', () => {
    const date = property('date');
    expect(propertyValueProblem(date, { start: '2026-02-30' })).toBe(
      'Field takes a date.',
    );
    expect(propertyValueProblem(date, { start: '2026-12-11T24:00' })).toBe(
      'Field takes a date.',
    );
    expect(
      propertyValueProblem(date, {
        start: '2026-12-11T09:00',
        end: '2026-12-12',
      }),
    ).toBe('Field: give both ends a time, or neither.');
    expect(
      propertyValueProblem(date, { start: '2026-12-11', end: '2026-12-10' }),
    ).toBe('Field must end after it starts.');
  });

  it('refuses any value for what Ariadne sets itself', () => {
    for (const type of [
      'createdTime',
      'editedTime',
      'createdBy',
      'editedBy',
      'id',
    ] as const) {
      expect(propertyValueProblem(property(type), 3)).toBe(
        'Field is set by Ariadne.',
      );
    }
  });
});

describe('parsePropertyText', () => {
  it('reads numbers written with commas, points, signs and currencies', () => {
    expect(parseNumber('1,234.5')).toBe(1234.5);
    expect(parseNumber('1.234,5')).toBe(1234.5);
    expect(parseNumber('12,5')).toBe(12.5);
    expect(parseNumber('50%')).toBe(50);
    expect(parseNumber('€ 12')).toBe(12);
    expect(parseNumber('EUR 12.50')).toBe(12.5);
    expect(parseNumber('-3e2')).toBe(-300);
    expect(parseNumber('twelve')).toBeUndefined();
    expect(parseNumber('1'.repeat(101))).toBeUndefined();
  });

  it('gives a value, a blank, or why not', () => {
    expect(parsePropertyText(property('number'), ' 1,5 ')).toEqual({
      value: 1.5,
    });
    expect(parsePropertyText(property('number'), 'lots')).toEqual({
      problem: 'Field takes a number.',
    });
    expect(parsePropertyText(property('email'), '  ')).toEqual({
      value: null,
    });
    expect(parsePropertyText(property('url'), 'example.com/x')).toEqual({
      value: 'https://example.com/x',
    });
    expect(parsePropertyText(property('text'), ' as typed ')).toEqual({
      value: ' as typed ',
    });
  });
});

describe('formatNumber', () => {
  it('shows each format', () => {
    const at = (numberFormat: Property['options']['numberFormat']) =>
      formatNumber(1234.5, { numberFormat }, 'en-US');
    expect(at('plain')).toBe('1234.5');
    expect(at('comma')).toBe('1,234.5');
    expect(at('percent')).toBe('1,234.5%');
    expect(at('progress')).toBe('1,234.5%');
    expect(at('currency')).toBe('€1,234.50');
    expect(
      formatNumber(3, { numberFormat: 'currency', currency: 'USD' }, 'en-US'),
    ).toBe('$3.00');
  });
});

describe('parseTime', () => {
  it('reads the ways people write a time', () => {
    expect(parseTime('14:30')).toBe('14:30');
    expect(parseTime('1430')).toBe('14:30');
    expect(parseTime('9')).toBe('09:00');
    expect(parseTime('2pm')).toBe('14:00');
    expect(parseTime('12 am')).toBe('00:00');
    expect(parseTime('2.30 p')).toBe('14:30');
    expect(parseTime('25:00')).toBeUndefined();
    expect(parseTime('13pm')).toBeUndefined();
    expect(parseTime('noonish')).toBeUndefined();
  });
});

describe('reading values', () => {
  it('says each value in plain words', () => {
    expect(propertyValueText(colours, [BLUE, RED])).toBe('Red, Blue');
    expect(propertyValueText(property('checkbox'), true)).toBe('Yes');
    expect(propertyValueText(property('id', { idPrefix: 'ROW' }), 12)).toBe(
      'ROW-12',
    );
    expect(
      propertyValueText(property('date'), {
        start: '2026-12-11T09:00',
        end: '2026-12-12T10:00',
      }),
    ).toBe('2026-12-11 09:00 → 2026-12-12 10:00');
    expect(propertyValueText(property('text'), undefined)).toBe('');
  });

  it('counts no text, no tick and no option as empty', () => {
    expect(isEmptyValue(undefined)).toBe(true);
    expect(isEmptyValue('')).toBe(true);
    expect(isEmptyValue(false)).toBe(true);
    expect(isEmptyValue([])).toBe(true);
    expect(isEmptyValue(0)).toBe(false);
  });

  it('lists the options a value picks in the property’s order', () => {
    expect(chosen(colours.options, [BLUE, RED]).map((c) => c.name)).toEqual([
      'Red',
      'Blue',
    ]);
  });

  it('gives a new option the colour fewest options have', () => {
    expect(nextChoiceColor([])).toBe('gray');
    expect(nextChoiceColor([{ color: 'gray' }, { color: 'red' }])).toBe(
      'orange',
    );
  });
});
