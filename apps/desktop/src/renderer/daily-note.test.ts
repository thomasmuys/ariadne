import type { DailyNote, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  dailyTitle,
  dayTasks,
  firstEmptyLine,
  localDay,
  neighbours,
} from './daily-note.ts';

const task = (n: number, fields: Partial<Task> = {}): Task => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  key: `T-${n}`,
  title: `Task ${n}`,
  status: 'todo',
  position: n,
  priority: 'none',
  dueDate: null,
  labels: [],
  kind: 'task',
  parentId: null,
  doneAt: null,
  projectId: null,
  sprintId: null,
  fieldValues: {},
  blockedBy: [],
  repeat: null,
  remindAt: null,
  fromRun: null,
  today: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...fields,
});

const note = (date: string, n: number): DailyNote => ({
  date,
  pageId: `00000000-0000-4000-8000-1000000000${String(n).padStart(2, '0')}`,
});

describe('daily note helpers', () => {
  it('names days in the local calendar', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31');
    expect(dailyTitle('2026-12-09')).toBe('Wednesday 9 December 2026');
  });

  it('finds the nearest notes either side, in any order', () => {
    const notes = [
      note('2026-12-01', 1),
      note('2026-12-09', 3),
      note('2026-12-05', 2),
    ];
    expect(neighbours(notes, '2026-12-05')).toEqual({
      previous: notes[0],
      next: notes[1],
    });
    expect(neighbours(notes, '2026-12-01')).toEqual({
      previous: undefined,
      next: notes[2],
    });
    // A day without a note still finds the ones around it.
    expect(neighbours(notes, '2026-12-07').previous).toBe(notes[2]);
  });

  it('lists tasks due and finished that day, and overdue ones only today', () => {
    const doneAt = new Date(2026, 11, 9, 10).toISOString();
    const yesterday = new Date(2026, 11, 8, 23, 30).toISOString();
    const tasks = [
      task(1, { dueDate: '2026-12-09' }),
      task(2, { dueDate: '2026-12-09', status: 'done', doneAt }),
      task(3, { dueDate: '2026-12-02' }),
      task(4, { dueDate: '2026-12-01', status: 'doing' }),
      task(5, { status: 'done', doneAt: yesterday }),
      task(6, { dueDate: '2026-12-10' }),
      task(7, { status: 'done', doneAt: null }),
    ];
    const today = dayTasks(tasks, '2026-12-09', '2026-12-09');
    expect(today.due.map((t) => t.key)).toEqual(['T-1']);
    expect(today.overdue.map((t) => t.key)).toEqual(['T-4', 'T-3']);
    expect(today.done.map((t) => t.key)).toEqual(['T-2']);

    const before = dayTasks(tasks, '2026-12-08', '2026-12-09');
    expect(before).toEqual({ overdue: [], due: [], done: [tasks[4]] });
  });
});

describe('firstEmptyLine', () => {
  type Node = { isTextblock: boolean; content: { size: number }; at: number };
  const doc = (nodes: Node[]) => ({
    descendants(f: (node: Node, pos: number) => boolean | void) {
      for (const node of nodes) if (f(node, node.at) === false) break;
    },
  });
  const block = (at: number, size: number): Node => ({
    isTextblock: true,
    content: { size },
    at,
  });

  it('finds the first empty line, else the end', () => {
    expect(firstEmptyLine(doc([block(0, 4), block(6, 0), block(8, 0)]))).toBe(
      7,
    );
    expect(firstEmptyLine(doc([block(0, 4)]))).toBe('end');
  });
});
