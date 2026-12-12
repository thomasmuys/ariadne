// @vitest-environment happy-dom
import type { Property, RowProperties } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { menuLines, toggled } from './choice-menu.ts';
import { setDay, setTime, withEnd, withTime } from './date-editor.ts';
import {
  dropTarget,
  reorderTarget,
  foldLabel,
  keyAction,
  shownProperties,
  valueOf,
  withPending,
} from './property-state.ts';

const prop = (id: string, type: Property['type']): Property => ({
  id,
  databaseId: '00000000-0000-4000-8000-000000000001',
  name: id,
  type,
  options: {},
});

const row: RowProperties = {
  databaseId: '00000000-0000-4000-8000-000000000001',
  properties: [
    prop('notes', 'text'),
    prop('tried', 'checkbox'),
    prop('made', 'createdTime'),
    prop('by', 'editedBy'),
  ],
  values: { notes: 'salty' },
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-02T09:00:00.000Z',
  createdBy: 'ai',
  editedBy: 'agent',
};

describe('what the block shows', () => {
  it('reads Ariadne’s own properties from the row', () => {
    expect(valueOf(row.properties[2]!, row)).toBe('2026-12-01T09:00:00.000Z');
    expect(valueOf(row.properties[3]!, row)).toBe('agent');
    expect(valueOf(row.properties[0]!, row)).toBe('salty');
  });

  it('folds empty properties unless shown or kept', () => {
    const names = (shown: Property[]) => shown.map((p) => p.id);
    expect(names(shownProperties(row, false, new Set()).shown)).toEqual([
      'notes',
      'made',
      'by',
    ]);
    expect(shownProperties(row, false, new Set()).folded).toBe(1);
    expect(
      names(shownProperties(row, false, new Set(['tried'])).shown),
    ).toEqual(['notes', 'tried', 'made', 'by']);
    expect(shownProperties(row, true, new Set()).shown).toHaveLength(4);
    expect(foldLabel(1, false)).toBe('Show 1 empty property');
    expect(foldLabel(3, false)).toBe('Show 3 empty properties');
    expect(foldLabel(3, true)).toBe('Hide empty properties');
  });

  it('lays values on their way over the host’s answer', () => {
    const next = withPending(
      row,
      new Map([
        ['notes', null],
        ['tried', true],
      ]),
    );
    expect(next.values).toEqual({ tried: true });
    expect(row.values).toEqual({ notes: 'salty' });
  });
});

describe('keys on a value', () => {
  const at = { at: 1, last: 3, type: 'text' as const };
  const press = (key: string, more = {}) =>
    keyAction(
      {
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        ...more,
      },
      at,
    );
  it('moves, leaves, clears and edits', () => {
    expect(press('ArrowDown')).toEqual({ kind: 'move', to: 2 });
    expect(press('ArrowUp')).toEqual({ kind: 'move', to: 0 });
    expect(press('End')).toEqual({ kind: 'move', to: 3 });
    expect(press('Escape')).toEqual({ kind: 'leave' });
    expect(press('Backspace')).toEqual({ kind: 'clear' });
    expect(press('F2')).toEqual({ kind: 'edit' });
    expect(press('a')).toEqual({ kind: 'edit', typed: 'a' });
    expect(press('a', { ctrlKey: true })).toBeUndefined();
    expect(press(' ')).toBeUndefined();
    expect(
      keyAction(
        {
          key: 'a',
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
        },
        { ...at, type: 'select' },
      ),
    ).toBeUndefined();
  });

  it('opens the property’s menu and moves the property', () => {
    expect(press('F10', { shiftKey: true })).toEqual({ kind: 'menu' });
    expect(press('ContextMenu')).toEqual({ kind: 'menu' });
    expect(press('ArrowUp', { altKey: true })).toEqual({
      kind: 'reorder',
      step: -1,
    });
    expect(press('ArrowDown', { altKey: true })).toEqual({
      kind: 'reorder',
      step: 1,
    });
  });
});

describe('moving a property', () => {
  const all = ['a', 'b', 'c', 'd'];
  it('steps past the neighbour on screen, over folded ones', () => {
    // b and c are empty and folded away.
    expect(reorderTarget(all, ['a', 'd'], 'a', 1)).toBe(3);
    expect(reorderTarget(all, ['a', 'd'], 'd', -1)).toBe(0);
    expect(reorderTarget(all, all, 'b', 1)).toBe(2);
    expect(reorderTarget(all, all, 'a', -1)).toBeUndefined();
    expect(reorderTarget(all, all, 'd', 1)).toBeUndefined();
  });

  it('drops before or after a property', () => {
    // a (0) dropped after c (2) lands at 2 once it left its place.
    expect(dropTarget(0, 2, true)).toBe(2);
    expect(dropTarget(0, 2, false)).toBe(1);
    expect(dropTarget(3, 1, false)).toBe(1);
    expect(dropTarget(3, 1, true)).toBe(2);
  });
});

describe('the option menu', () => {
  const choices = [
    { id: 'a', name: 'Not started', group: 'todo' as const },
    { id: 'b', name: 'Cooking', group: 'doing' as const },
    { id: 'c', name: 'Done', group: 'done' as const },
  ];
  it('groups a status’s options and offers Clear for a set value', () => {
    expect(menuLines('status', choices, 'b', '').map((l) => l.kind)).toEqual([
      'group',
      'choice',
      'group',
      'choice',
      'group',
      'choice',
      'clear',
    ]);
  });
  it('finds options by their words and offers Create for a new name', () => {
    expect(menuLines('select', choices, undefined, 'o')).toEqual([
      { kind: 'choice', choice: choices[0], picked: false },
      { kind: 'choice', choice: choices[1], picked: false },
      { kind: 'choice', choice: choices[2], picked: false },
      { kind: 'create', name: 'o' },
    ]);
    expect(menuLines('select', choices, undefined, ' done ')).toEqual([
      { kind: 'choice', choice: choices[2], picked: false },
    ]);
    expect(menuLines('multiSelect', [], undefined, '')).toEqual([
      { kind: 'none' },
    ]);
  });
  it('ticks multi-select options on and off', () => {
    expect(toggled(undefined, 'a')).toEqual(['a']);
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('date values', () => {
  it('sets either end, moving the other along when it would come first', () => {
    expect(setDay(undefined, 'start', '2026-12-14')).toEqual({
      start: '2026-12-14',
    });
    const range = { start: '2026-12-14T09:00', end: '2026-12-16T17:00' };
    expect(setDay(range, 'start', '2026-12-20')).toEqual({
      start: '2026-12-20T09:00',
      end: '2026-12-20T17:00',
    });
    expect(setDay(range, 'end', '2026-12-10')).toEqual({
      start: '2026-12-10T09:00',
      end: '2026-12-10T17:00',
    });
    expect(setTime(range, 'end', '08:00')).toEqual({
      start: '2026-12-14T09:00',
      end: '2026-12-16T08:00',
    });
    expect(
      setTime(
        { start: '2026-12-14T09:00', end: '2026-12-14T10:00' },
        'start',
        '11:00',
      ),
    ).toEqual({
      start: '2026-12-14T11:00',
      end: '2026-12-14T11:00',
    });
  });
  it('adds and takes off an end and times', () => {
    expect(withEnd({ start: '2026-12-14' }, true)).toEqual({
      start: '2026-12-14',
      end: '2026-12-14',
    });
    expect(withEnd({ start: '2026-12-14', end: '2026-12-15' }, false)).toEqual({
      start: '2026-12-14',
    });
    expect(withTime({ start: '2026-12-14', end: '2026-12-15' }, true)).toEqual({
      start: '2026-12-14T09:00',
      end: '2026-12-15T09:00',
    });
    expect(withTime({ start: '2026-12-14T13:30' }, false)).toEqual({
      start: '2026-12-14',
    });
  });
});
