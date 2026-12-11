import type {
  CustomField,
  Project,
  Sprint,
  Task,
  TaskLabel,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { typicalMs } from '../../../../../test-fixtures/timing.ts';
import { groupTasks, inOrder, type GroupSource } from './task-groups.ts';

let n = 0;
function task(fields: Partial<Task> = {}): Task {
  n += 1;
  return {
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
  };
}

const uuid = (k: number) =>
  `00000000-0000-4000-9000-${String(k).padStart(12, '0')}`;
const BUG: TaskLabel = { id: uuid(1), name: 'Bug', color: 'red' };
const UI: TaskLabel = { id: uuid(2), name: 'UI', color: 'blue' };
const GAME: Project = { id: uuid(3), name: 'Game' } as Project;
const OPEN: Sprint = {
  id: uuid(4),
  name: 'Sprint 1',
  startDate: '2026-12-07',
  endDate: '2026-12-20',
  closedAt: null,
};
const CLOSED: Sprint = {
  id: uuid(5),
  name: 'Sprint 0',
  startDate: '2026-11-23',
  endDate: '2026-12-06',
  closedAt: '2026-12-06T18:00:00.000Z',
};
const ENGINE: CustomField = {
  id: uuid(6),
  projectId: GAME.id,
  name: 'Engine',
  type: 'choice',
  choices: [
    { id: uuid(7), name: 'Unity' },
    { id: uuid(8), name: 'Godot' },
  ],
};

/** A source of `tasks`, on Friday 11 December 2026. */
function source(tasks: Task[], more: Partial<GroupSource> = {}): GroupSource {
  return {
    tasks,
    all: tasks,
    inScope: tasks,
    labels: [BUG, UI],
    sprints: [CLOSED, OPEN],
    fields: [ENGINE],
    projects: [GAME],
    project: undefined,
    sort: 'manual',
    today: '2026-12-11',
    ...more,
  };
}

/** Each group's name and its tasks' titles. */
const named = (groups: ReturnType<typeof groupTasks>) =>
  groups.map((g) => [g.name, g.tasks.map((t) => t.title)]);

describe('grouping the list', () => {
  it('groups by status in board order, empty groups included', () => {
    const tasks = [
      task({ title: 'B', status: 'todo', position: 2 }),
      task({ title: 'A', status: 'todo', position: 1 }),
      task({ title: 'D', status: 'done', position: 1 }),
    ];
    const groups = groupTasks('status', source(tasks));
    expect(named(groups)).toEqual([
      ['To do', ['A', 'B']],
      ['Doing', []],
      ['Done', ['D']],
    ]);
    expect(groups[1]!.moveIn(tasks[0]!)).toEqual({ status: 'doing' });
  });

  it('groups by priority, Urgent first, and moving in sets it', () => {
    const tasks = [
      task({ title: 'Low', priority: 'low' }),
      task({ title: 'Urgent', priority: 'urgent' }),
      task({ title: 'None' }),
    ];
    const groups = groupTasks('priority', source(tasks));
    expect(named(groups)).toEqual([
      ['Urgent', ['Urgent']],
      ['High', []],
      ['Medium', []],
      ['Low', ['Low']],
      ['No priority', ['None']],
    ]);
    expect(groups[1]!.moveIn(tasks[0]!)).toEqual({
      fields: { priority: 'high' },
    });
  });

  it('puts a task with several labels under each, and swaps the one left', () => {
    const both = task({ title: 'Both', labels: [BUG.id, UI.id] });
    const plain = task({ title: 'Plain' });
    const groups = groupTasks('label', source([both, plain]));
    expect(named(groups)).toEqual([
      ['Bug', ['Both']],
      ['UI', ['Both']],
      ['No labels', ['Plain']],
    ]);
    // From Bug to UI: Bug goes, UI stays once.
    expect(groups[1]!.moveIn(both, BUG.id)).toEqual({
      fields: { labels: [UI.id] },
    });
    expect(groups[0]!.moveIn(plain, 'none')).toEqual({
      fields: { labels: [BUG.id] },
    });
    expect(groups[2]!.moveIn(both, UI.id)).toEqual({ fields: { labels: [] } });
  });

  it('groups by project; a subtask moves only with its parent', () => {
    const top = task({ title: 'Top', projectId: GAME.id });
    const sub = task({ title: 'Sub', projectId: GAME.id, parentId: top.id });
    const loose = task({ title: 'Loose' });
    const groups = groupTasks('project', source([top, sub, loose]));
    expect(named(groups)).toEqual([
      ['Game', ['Top', 'Sub']],
      ['No project', ['Loose']],
    ]);
    expect(groups[0]!.moveIn(loose)).toEqual({
      fields: { projectId: GAME.id },
    });
    expect(groups[1]!.moveIn(sub)).toBeUndefined();
  });

  it('groups by epic, subtasks of its tasks too, and an epic stays put', () => {
    const epic = task({ title: 'Combat', kind: 'epic', key: 'T-90' });
    const child = task({ title: 'Sword', parentId: epic.id });
    const grandchild = task({ title: 'Swing', parentId: child.id });
    const loose = task({ title: 'Loose' });
    const tasks = [epic, child, grandchild, loose];
    const groups = groupTasks('epic', source(tasks));
    expect(named(groups)).toEqual([
      ['T-90 Combat', ['Combat', 'Sword', 'Swing']],
      ['No epic', ['Loose']],
    ]);
    expect(groups[0]!.moveIn(loose)).toEqual({
      fields: { parentId: epic.id },
    });
    expect(groups[1]!.moveIn(epic)).toBeUndefined();
    // A subtask goes with its parent task: dropping it alone would cut it off.
    expect(groups[1]!.moveIn(grandchild)).toBeUndefined();
    expect(groups[1]!.moveIn(child)).toEqual({ fields: { parentId: null } });
  });

  it('groups by sprint: a closed one only while it holds tasks, and takes none', () => {
    const late = task({ title: 'Late', sprintId: CLOSED.id });
    const now = task({ title: 'Now', sprintId: OPEN.id });
    const groups = groupTasks('sprint', source([late, now]));
    expect(named(groups)).toEqual([
      ['Sprint 0', ['Late']],
      ['Sprint 1', ['Now']],
      ['Backlog', []],
    ]);
    expect(groups[0]!.moveIn(now)).toBeUndefined();
    expect(groups[0]!.adds).toBe(false);
    expect(groups[1]!.moveIn(late)).toEqual({
      fields: { sprintId: OPEN.id },
    });
    expect(named(groupTasks('sprint', source([now])))).toEqual([
      ['Sprint 1', ['Now']],
      ['Backlog', []],
    ]);
  });

  it('groups by due date from Friday 11 December', () => {
    const tasks = [
      task({ title: 'Late', dueDate: '2026-12-09' }),
      task({ title: 'Done late', dueDate: '2026-12-09', status: 'done' }),
      task({ title: 'Today', dueDate: '2026-12-11' }),
      task({ title: 'Sunday', dueDate: '2026-12-13' }),
      task({ title: 'Next week', dueDate: '2026-12-14' }),
      task({ title: 'Undated' }),
    ];
    const groups = groupTasks('due', source(tasks));
    expect(named(groups)).toEqual([
      ['Overdue', ['Late']],
      ['Today', ['Today']],
      ['This week', ['Sunday']],
      ['Later', ['Next week']],
      ['Past', ['Done late']],
      ['No due date', ['Undated']],
    ]);
    // Only Today and No due date name a date to move to.
    expect(groups.map((g) => g.moveIn(tasks[5]!))).toEqual([
      undefined,
      { fields: { dueDate: '2026-12-11' } },
      undefined,
      undefined,
      undefined,
      { fields: { dueDate: null } },
    ]);
    expect(groups.map((g) => g.adds)).toEqual([
      false,
      true,
      false,
      false,
      false,
      true,
    ]);
  });

  it("groups by a choice field; only its project's tasks take a value", () => {
    const unity = task({
      title: 'Unity',
      projectId: GAME.id,
      fieldValues: { [ENGINE.id]: uuid(7) },
    });
    const other = task({ title: 'Other' });
    const groups = groupTasks(`field:${ENGINE.id}`, source([unity, other]));
    expect(named(groups)).toEqual([
      ['Unity', ['Unity']],
      ['Godot', []],
      ['No Engine', ['Other']],
    ]);
    expect(groups[1]!.moveIn(unity)).toEqual({
      fields: { fieldValues: { [ENGINE.id]: uuid(8) } },
    });
    expect(groups[1]!.moveIn(other)).toBeUndefined();
    // A new task goes to the project shown, which must be the field's.
    expect(groups[1]!.adds).toBe(false);
    const inGame = groupTasks(
      `field:${ENGINE.id}`,
      source([unity], { project: GAME.id }),
    );
    expect(inGame[1]!.adds).toBe(true);
  });

  it('groups by status when the field grouped by is gone', () => {
    const groups = groupTasks(`field:${uuid(99)}`, source([task()]));
    expect(groups.map((g) => g.key)).toEqual(['todo', 'doing', 'done']);
  });

  it('shows one group of everything without grouping, and it takes no drops', () => {
    const tasks = [task({ title: 'A' }), task({ title: 'B', status: 'done' })];
    const [all, ...rest] = groupTasks('none', source(tasks));
    expect(rest).toEqual([]);
    expect(all!.tasks.map((t) => t.title)).toEqual(['A', 'B']);
    expect(all!.moveIn(tasks[0]!)).toBeUndefined();
  });

  it('orders each group by the sort chosen', () => {
    const tasks = [
      task({ title: 'Old', updatedAt: '2026-12-01T00:00:00.000Z' }),
      task({ title: 'Fresh', updatedAt: '2026-12-10T00:00:00.000Z' }),
    ];
    const groups = groupTasks('priority', source(tasks, { sort: 'updated' }));
    expect(groups.at(-1)!.tasks.map((t) => t.title)).toEqual(['Fresh', 'Old']);
  });
});

describe('manual order across statuses', () => {
  it('lists by status, then place, as the board does', () => {
    const tasks = [
      task({ title: 'Done', status: 'done', position: 0 }),
      task({ title: 'Second', status: 'todo', position: 5 }),
      task({ title: 'Doing', status: 'doing', position: 0 }),
      task({ title: 'First', status: 'todo', position: 1 }),
    ];
    expect(inOrder(tasks, 'manual', []).map((t) => t.title)).toEqual([
      'First',
      'Second',
      'Doing',
      'Done',
    ]);
  });
});

describe('at scale', () => {
  it('groups 10,000 tasks under 100 epics quickly', () => {
    const epics = Array.from({ length: 100 }, () => task({ kind: 'epic' }));
    const parents = Array.from({ length: 3000 }, (_, i) =>
      task({ parentId: epics[i % 100]!.id, labels: [BUG.id] }),
    );
    const subtasks = Array.from({ length: 6900 }, (_, i) =>
      task({ parentId: parents[i % 3000]!.id, priority: 'high' }),
    );
    const all = [...epics, ...parents, ...subtasks];
    const at = source(all);
    // Each epic's tasks found once, not by reading the list per task.
    expect(typicalMs(() => groupTasks('epic', at))).toBeLessThan(150);
    expect(typicalMs(() => groupTasks('label', at))).toBeLessThan(150);
    const groups = groupTasks('epic', at);
    expect(groups[0]!.tasks).toHaveLength(1 + 30 + 69);
  });
});
