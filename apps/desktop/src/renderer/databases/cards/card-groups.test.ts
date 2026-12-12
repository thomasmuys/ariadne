import {
  DEFAULT_VIEW_SETTINGS,
  type DatabaseRow,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  cardGroups,
  ONE_LANE,
  withFolded,
  withGroupAt,
} from './card-groups.ts';
import { cardTowards } from './card-keys.ts';
import {
  accepts,
  changesFor,
  groupAt,
  nudged,
  valuesFor,
} from './card-moves.ts';

/*
 * How the board and list group their cards (#909), where the arrows go and
 * what a move changes, on a small database worked out by hand: tasks with
 * a status (To do, Done) and a ticked or unticked Urgent box.
 */

const DB = '00000000-0000-4000-8000-000000000001';
const STATUS: Property = {
  id: 'status',
  databaseId: DB,
  name: 'Status',
  type: 'status',
  options: {
    choices: [
      { id: 'todo', name: 'To do', group: 'todo' },
      { id: 'done', name: 'Done', group: 'done' },
    ],
  },
};
const URGENT: Property = {
  id: 'urgent',
  databaseId: DB,
  name: 'Urgent',
  type: 'checkbox',
  options: {},
};
const NOTES: Property = { ...URGENT, id: 'notes', name: 'Notes', type: 'text' };
const PROPERTIES = [STATUS, URGENT, NOTES];

const row = (id: string, values: DatabaseRow['values']): DatabaseRow => ({
  id,
  title: id,
  values,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
});

const ROWS = [
  row('a', { status: 'todo', urgent: true }),
  row('b', { status: 'todo' }),
  row('c', { status: 'done', urgent: true }),
  row('d', {}),
];

const board = (more: Partial<DatabaseViewSettings> = {}) => ({
  ...DEFAULT_VIEW_SETTINGS,
  layout: 'board' as const,
  groupBy: STATUS.id,
  ...more,
});

const ids = (rows: readonly DatabaseRow[]) => rows.map((r) => r.id);

describe('cardGroups', () => {
  it('groups by the view’s property, folded groups marked', () => {
    const groups = cardGroups(
      board({ folded: [`${STATUS.id}:done`] }),
      PROPERTIES,
      ROWS,
    );
    expect(groups.groups.map((g) => [g.name, ids(g.rows), g.folded])).toEqual([
      ['No Status', ['d'], false],
      ['To do', ['a', 'b'], false],
      ['Done', ['c'], true],
    ]);
    expect(groups.keys).toEqual(['', 'todo', 'done']);
  });

  it('shows one group of every row in a gallery, or by a property it can’t group by', () => {
    for (const settings of [
      { ...board(), layout: 'gallery' as const },
      board({ groupBy: NOTES.id }),
    ]) {
      const groups = cardGroups(settings, PROPERTIES, ROWS);
      expect(groups.by).toBeUndefined();
      expect(groups.groups.map((g) => ids(g.rows))).toEqual([
        ['a', 'b', 'c', 'd'],
      ]);
    }
  });

  it('gives each lane the same columns, with its own rows', () => {
    const groups = cardGroups(
      board({ subGroupBy: URGENT.id, hideEmptyGroups: true }),
      PROPERTIES,
      ROWS,
    );
    expect(
      groups.lanes?.map((lane) => [
        lane.name,
        lane.columns.map((c) => [c.name, ids(c.rows)]),
      ]),
    ).toEqual([
      [
        'Not ticked',
        [
          ['No Status', ['d']],
          ['To do', ['b']],
          ['Done', []],
        ],
      ],
      [
        'Ticked',
        [
          ['No Status', []],
          ['To do', ['a']],
          ['Done', ['c']],
        ],
      ],
    ]);
  });

  it('folds, unfolds and reorders groups in the view’s settings', () => {
    const folded = withFolded(board(), 'status:todo', true);
    expect(folded.folded).toEqual(['status:todo']);
    expect(withFolded(folded, 'status:todo', false).folded).toEqual([]);
    // A view keeps 400 folds: the oldest gives way to the newest.
    const many = Array.from({ length: 400 }, (_, at) => `date:${at}`);
    const full = withFolded(board({ folded: many }), 'status:todo', true);
    expect(full.folded).toHaveLength(400);
    expect(full.folded.at(-1)).toBe('status:todo');
    expect(full.folded[0]).toBe('date:1');
    const moved = withGroupAt(board(), 'status', ['', 'todo', 'done'], {
      key: '',
      to: 2,
    });
    expect(moved.groupOrder).toEqual({ status: ['todo', 'done', ''] });
    expect(
      cardGroups(moved, PROPERTIES, ROWS).groups.map((g) => g.key),
    ).toEqual(['todo', 'done', '']);
  });
});

describe('cardTowards', () => {
  const groups = cardGroups(board(), PROPERTIES, ROWS);
  const at = (row: string, group: string) => ({ row, group, lane: ONE_LANE });

  it('moves in a board column, then across at the same height', () => {
    expect(
      cardTowards(groups, at('a', 'todo'), 'down', {
        layout: 'board',
        across: 1,
      }),
    ).toEqual(at('b', 'todo'));
    expect(
      cardTowards(groups, at('b', 'todo'), 'down', {
        layout: 'board',
        across: 1,
      }),
    ).toBeUndefined();
    expect(
      cardTowards(groups, at('b', 'todo'), 'right', {
        layout: 'board',
        across: 1,
      }),
    ).toEqual(at('c', 'done'));
    expect(
      cardTowards(groups, at('a', 'todo'), 'left', {
        layout: 'board',
        across: 1,
      }),
    ).toEqual(at('d', ''));
  });

  it('goes through every section of a list, and the grid of a gallery', () => {
    const list = cardGroups({ ...board(), layout: 'list' }, PROPERTIES, ROWS);
    expect(
      cardTowards(list, at('d', ''), 'down', { layout: 'list', across: 1 }),
    ).toEqual(at('a', 'todo'));
    const gallery = cardGroups(
      { ...board(), layout: 'gallery' },
      PROPERTIES,
      ROWS,
    );
    expect(
      cardTowards(gallery, at('a', ''), 'down', {
        layout: 'gallery',
        across: 3,
      }),
    ).toEqual(at('d', ''));
    expect(
      cardTowards(gallery, at('b', ''), 'left', {
        layout: 'gallery',
        across: 3,
      }),
    ).toEqual(at('a', ''));
  });
});

describe('moves', () => {
  const groups = cardGroups(board({ subGroupBy: URGENT.id }), PROPERTIES, ROWS);
  const b = ROWS[1]!;

  it('sets the column’s and the lane’s values, with what each held', () => {
    expect(
      changesFor(
        groups,
        b,
        { row: 'b', group: 'todo', lane: 'false' },
        {
          group: 'done',
          lane: 'true',
        },
      ),
    ).toEqual([
      [STATUS, 'done', 'todo'],
      [URGENT, true, null],
    ]);
  });

  it('finds the next column or lane for Alt and an arrow', () => {
    const ref = { row: 'b', group: 'todo', lane: 'false' };
    expect(nudged(groups, ref, 1, 'group')).toEqual({
      group: 'done',
      lane: 'false',
    });
    expect(nudged(groups, ref, 1, 'lane')).toEqual({
      group: 'todo',
      lane: 'true',
    });
    expect(nudged(groups, ref, -1, 'lane')).toBeUndefined();
  });

  it('starts a row added to a group with its values', () => {
    expect(valuesFor(groups, 'done', 'true')).toEqual([
      [STATUS, 'done'],
      [URGENT, true],
    ]);
    expect(valuesFor(groups, '', 'false')).toEqual([[URGENT, false]]);
  });

  it('takes cards across columns and lanes, and heads within their lane', () => {
    const card = {
      kind: 'card' as const,
      ref: { row: 'b', group: 'todo', lane: 'false' },
    };
    expect(accepts(groups, card, { group: 'done', lane: 'true' })).toBe(true);
    expect(accepts(groups, card, { group: 'todo', lane: 'false' })).toBe(false);
    const head = { kind: 'group' as const, key: 'todo', lane: 'false' };
    expect(accepts(groups, head, { group: 'done', lane: 'true' })).toBe(false);
  });

  it('reads the group a focus key is in', () => {
    expect(groupAt(groups, 'false|done|c')?.group.key).toBe('done');
    expect(groupAt(groups, `head|${ONE_LANE}|true`)?.group.name).toBe('Ticked');
    // The "No Status" column of the "Not ticked" lane is not a lane.
    expect(groupAt(groups, 'head|false|')?.group.name).not.toBe('Not ticked');
  });

  it('takes a lane head on another lane only', () => {
    const lane = { kind: 'group' as const, key: 'true', lane: ONE_LANE };
    expect(accepts(groups, lane, { group: 'false', lane: ONE_LANE })).toBe(
      true,
    );
    expect(accepts(groups, lane, { group: 'done', lane: 'false' })).toBe(false);
    const card = {
      kind: 'card' as const,
      ref: { row: 'b', group: 'todo', lane: 'false' },
    };
    expect(accepts(groups, card, { group: 'true', lane: ONE_LANE })).toBe(
      false,
    );
  });
});
