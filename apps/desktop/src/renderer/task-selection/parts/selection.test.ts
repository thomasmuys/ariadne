import { describe, expect, it } from 'vitest';
import {
  bulkChoices,
  changeOf,
  changeWords,
  clicked,
  kept,
  NOTHING,
} from './selection.ts';

const ORDER = ['a', 'b', 'c', 'd', 'e'];
const ids = (selected: { ids: ReadonlySet<string> }) =>
  [...selected.ids].sort();

describe('clicked', () => {
  it('toggles one task with Ctrl and counts ranges from it', () => {
    let s = clicked(NOTHING, ORDER, 'b', { toggle: true, range: false });
    s = clicked(s, ORDER, 'd', { toggle: false, range: true });
    expect(ids(s)).toEqual(['b', 'c', 'd']);
    // Upwards from the same task, adding to what is there.
    s = clicked(s, ORDER, 'a', { toggle: false, range: true });
    expect(ids(s)).toEqual(['a', 'b', 'c', 'd']);
    s = clicked(s, ORDER, 'c', { toggle: true, range: false });
    expect(ids(s)).toEqual(['a', 'b', 'd']);
    expect(s.anchor).toBe('c');
  });

  it('toggles on Shift when there is nothing to count from', () => {
    expect(
      ids(clicked(NOTHING, ORDER, 'c', { toggle: false, range: true })),
    ).toEqual(['c']);
  });
});

describe('kept', () => {
  it('keeps only tasks still shown, and the same selection when all are', () => {
    const s = { ids: new Set(['a', 'c']), anchor: 'c' };
    expect(kept(s, ORDER)).toBe(s);
    expect(kept(s, ['a', 'b'])).toEqual({
      ids: new Set(['a']),
      anchor: undefined,
    });
  });
});

describe('changeOf', () => {
  // Thursday.
  const today = '2026-12-10';
  it('reads each picker choice as a change', () => {
    expect(changeOf('status:doing', today)).toEqual({
      field: 'status',
      status: 'doing',
    });
    expect(changeOf('priority:urgent', today)).toEqual({
      field: 'priority',
      priority: 'urgent',
    });
    expect(changeOf('due:tomorrow', today)).toEqual({
      field: 'dueDate',
      dueDate: '2026-12-11',
    });
    expect(changeOf('due:monday', today)).toEqual({
      field: 'dueDate',
      dueDate: '2026-12-14',
    });
    expect(changeOf('due:week', today)).toEqual({
      field: 'dueDate',
      dueDate: '2026-12-17',
    });
    expect(changeOf('due:none', today)).toEqual({
      field: 'dueDate',
      dueDate: null,
    });
    expect(changeOf('project:', today)).toEqual({
      field: 'project',
      projectId: null,
    });
    expect(changeOf('label-:l1', today)).toEqual({
      field: 'label',
      labelId: 'l1',
      on: false,
    });
    expect(changeOf('today:on', today)).toEqual({
      field: 'today',
      on: true,
      day: today,
    });
    expect(changeOf('today:off', today)).toMatchObject({ on: false });
    // The heading, and anything else, changes nothing.
    expect(changeOf('', today)).toBeUndefined();
    expect(changeOf('status:later', today)).toBeUndefined();
  });

  it('counts next Monday from a Monday as a week on', () => {
    expect(changeOf('due:monday', '2026-12-14')).toEqual({
      field: 'dueDate',
      dueDate: '2026-12-21',
    });
  });

  it('gives every choice the bar offers a change', () => {
    const choices = bulkChoices({
      labels: [{ id: 'l1', name: 'Bug', color: 'red' }],
      projects: [],
    });
    for (const list of Object.values(choices)) {
      for (const choice of list.slice(1))
        expect(changeOf(choice.value, today)).toBeDefined();
    }
  });
});

describe('changeWords', () => {
  const names = { label: () => 'Bug', project: () => 'Game' };
  it('says what happened to how many tasks', () => {
    expect(changeWords({ field: 'priority', priority: 'high' }, 3, names)).toBe(
      'Priority set to High on 3 tasks.',
    );
    expect(changeWords({ field: 'status', status: 'done' }, 1, names)).toBe(
      '1 task moved to Done.',
    );
    expect(
      changeWords({ field: 'label', labelId: 'x', on: false }, 2, names),
    ).toBe('Label Bug taken off 2 tasks.');
    expect(
      changeWords({ field: 'today', on: true, day: '2026-12-11' }, 2, names),
    ).toBe('2 tasks added to Today.');
    expect(
      changeWords({ field: 'today', on: false, day: '2026-12-11' }, 1, names),
    ).toBe('1 task removed from Today.');
  });
});
