import { describe, expect, it } from 'vitest';
import type { Property, PropertyChoice, PropertyValue } from './databases.ts';
import { canRetypeFrom, convertProperty } from './property-convert.ts';

type Shape = Pick<Property, 'name' | 'type' | 'options'>;

let ids = 0;
const newId = () => `new-${++ids}`;
const rows = (...values: PropertyValue[]) =>
  values.map((value, i) => ({ rowId: `r${i + 1}`, value }));

const text: Shape = { name: 'Notes', type: 'text', options: {} };
const choices: PropertyChoice[] = [
  { id: 'a', name: 'Soup', color: 'red' },
  { id: 'b', name: 'Bread', color: 'blue' },
];
const select: Shape = { name: 'Kind', type: 'select', options: { choices } };
const multi: Shape = {
  name: 'Tags',
  type: 'multiSelect',
  options: { choices },
};

describe('changing a property’s type', () => {
  it('turns text into options, one per name, ignoring case', () => {
    ids = 0;
    const out = convertProperty(
      text,
      { type: 'select' },
      rows('Soup', 'soup', 'Bread', ''),
      newId,
    );
    expect(out.options.choices?.map((c) => [c.id, c.name])).toEqual([
      ['new-1', 'Soup'],
      ['new-2', 'Bread'],
    ]);
    expect(out.values).toEqual([
      { rowId: 'r1', value: 'new-1' },
      { rowId: 'r2', value: 'new-1' },
      { rowId: 'r3', value: 'new-2' },
    ]);
    expect(out.lost).toBe(0);
  });

  it('splits text at commas for a multi-select', () => {
    ids = 0;
    const out = convertProperty(
      text,
      { type: 'multiSelect' },
      rows('Soup, Bread', 'Bread'),
      newId,
    );
    expect(out.values).toEqual([
      { rowId: 'r1', value: ['new-1', 'new-2'] },
      { rowId: 'r2', value: ['new-2'] },
    ]);
  });

  it('turns options back into their names', () => {
    const out = convertProperty(
      multi,
      { type: 'text' },
      rows(['b', 'a'], ['a']),
      newId,
    );
    expect(out.values).toEqual([
      { rowId: 'r1', value: 'Bread, Soup' },
      { rowId: 'r2', value: 'Soup' },
    ]);
    expect(out.options).toEqual({});
  });

  it('keeps a select’s options and their ids as a multi-select', () => {
    const out = convertProperty(
      select,
      { type: 'multiSelect' },
      rows('a'),
      newId,
    );
    expect(out.options.choices).toEqual(choices);
    expect(out.values).toEqual([{ rowId: 'r1', value: ['a'] }]);
    expect(out.lost).toBe(0);
  });

  it('keeps a multi-select’s first option as a select and counts the rest', () => {
    const out = convertProperty(
      multi,
      { type: 'select' },
      rows(['b', 'a'], ['a']),
      newId,
    );
    expect(out.values).toEqual([
      { rowId: 'r1', value: 'b' },
      { rowId: 'r2', value: 'a' },
    ]);
    expect(out.lost).toBe(1);
  });

  it('gives a status’s options a group', () => {
    const out = convertProperty(select, { type: 'status' }, [], newId);
    expect(out.options.choices?.map((c) => c.group)).toEqual(['todo', 'todo']);
  });

  it('writes numbers as digits, and reads them back', () => {
    const number: Shape = {
      name: 'Minutes',
      type: 'number',
      options: { numberFormat: 'currency', currency: 'EUR' },
    };
    expect(
      convertProperty(number, { type: 'text' }, rows(1234.5, 3), newId).values,
    ).toEqual([
      { rowId: 'r1', value: '1234.5' },
      { rowId: 'r2', value: '3' },
    ]);
    const back = convertProperty(
      text,
      { type: 'number', options: { numberFormat: 'percent' } },
      rows('1,234.5', 'about ten', '12'),
      newId,
    );
    expect(back.values).toEqual([
      { rowId: 'r1', value: 1234.5 },
      { rowId: 'r3', value: 12 },
    ]);
    expect(back.lost).toBe(1);
    expect(back.options).toEqual({ numberFormat: 'percent' });
  });

  it('counts text that is no web address, email or day', () => {
    const out = convertProperty(
      text,
      { type: 'email' },
      rows('ann@example.com', 'Ann'),
      newId,
    );
    expect(out.values).toEqual([{ rowId: 'r1', value: 'ann@example.com' }]);
    expect(out.lost).toBe(1);
    const days = convertProperty(
      text,
      { type: 'date' },
      rows('2026-12-11', '2026-02-30', 'soon'),
      newId,
    );
    expect(days.values).toEqual([
      { rowId: 'r1', value: { start: '2026-12-11' } },
    ]);
    expect(days.lost).toBe(2);
  });

  it('reads yes and no as a checkbox', () => {
    const out = convertProperty(
      text,
      { type: 'checkbox' },
      rows('Yes', 'no', 'maybe'),
      newId,
    );
    expect(out.values).toEqual([{ rowId: 'r1', value: true }]);
    expect(out.lost).toBe(1);
  });

  it('leaves Ariadne’s own types empty, counting what was there', () => {
    const out = convertProperty(text, { type: 'id' }, rows('a', 'b'), newId);
    expect(out).toEqual({ options: {}, values: [], lost: 2 });
  });

  it('counts options past the most a property can have', () => {
    const many = Array.from({ length: 101 }, (_, i) => `Name ${i}`);
    const out = convertProperty(text, { type: 'select' }, rows(...many), newId);
    expect(out.options.choices).toHaveLength(100);
    expect(out.lost).toBe(1);
  });

  it('changes nothing for the same type, but a number’s format', () => {
    expect(
      convertProperty(select, { type: 'select' }, rows('a'), newId),
    ).toEqual({
      options: { choices },
      values: [{ rowId: 'r1', value: 'a' }],
      lost: 0,
    });
  });

  it('keeps times and authors as they are, but lets an ID change', () => {
    expect(canRetypeFrom('createdTime')).toBe(false);
    expect(canRetypeFrom('editedBy')).toBe(false);
    expect(canRetypeFrom('id')).toBe(true);
    expect(canRetypeFrom('text')).toBe(true);
    const id: Shape = { name: 'ID', type: 'id', options: { idPrefix: 'ROW' } };
    expect(
      convertProperty(id, { type: 'text' }, rows(7), newId).values,
    ).toEqual([{ rowId: 'r1', value: 'ROW-7' }]);
  });
});
