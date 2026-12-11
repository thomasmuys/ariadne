import { RpcMethods, TaskBulkMethods } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { agentRuns } from '../db/schema.ts';
import { BulkTaskChanges } from '../tasks/bulk.ts';
import { makePlanTasks } from './plan-tasks.ts';
import {
  assistant,
  create,
  database,
  fakeClaude,
  projectId,
  settled,
  tasks,
  useRunsFixture,
} from './runs-test-setup.ts';
import type { AgentRuns } from './runs.ts';
import { eq } from 'drizzle-orm';

useRunsFixture();

const PLAN = 'Here is the plan:\n\n1. Add the table\n2. Show it\n';

/** A run that only read and planned, and has ended. */
async function plannedRun(): Promise<{ runs: AgentRuns; id: string }> {
  const runs = create(
    fakeClaude(function* () {
      yield assistant({ type: 'text', text: PLAN });
    }),
  );
  const { id } = await runs.start({
    projectId,
    prompt: 'Plan the table',
    permissionMode: 'plan',
  });
  await settled(runs, id);
  return { runs, id };
}

/** Makes tasks as the RPC server would: params through the contract. */
function make(runs: AgentRuns, params: unknown, origin?: unknown) {
  const parsed = RpcMethods['runs.makeTasks'].params.parse(params);
  return makePlanTasks({ db: database.db, runs, tasks }, parsed, origin);
}

describe('making tasks from a run', () => {
  it('makes a task per title in the run’s project, linked to the run', async () => {
    const { runs, id } = await plannedRun();
    const made = make(runs, {
      id,
      titles: ['Add the table', '  Show   it '],
    });
    expect(made.map((task) => [task.title, task.kind])).toEqual([
      ['Add the table', 'task'],
      ['Show it', 'task'],
    ]);
    expect(made.every((task) => task.projectId === projectId)).toBe(true);
    expect(made.every((task) => task.fromRun === id)).toBe(true);
    expect(made.every((task) => task.status === 'todo')).toBe(true);
    // In the order of the plan, at the end of To do.
    const todo = tasks.list().filter((task) => task.status === 'todo');
    expect(todo.slice(-2).map((task) => task.title)).toEqual([
      'Add the table',
      'Show it',
    ]);
  });

  it('puts them inside a new epic when asked, the epic first', async () => {
    const { runs, id } = await plannedRun();
    const [epic, ...inside] = make(runs, {
      id,
      titles: ['Add the table', 'Show it'],
      epic: 'Plan the table',
    });
    expect(epic?.kind).toBe('epic');
    expect(epic?.title).toBe('Plan the table');
    expect(epic?.fromRun).toBe(id);
    expect(inside.map((task) => task.parentId)).toEqual([epic?.id, epic?.id]);
    expect(inside.every((task) => task.projectId === projectId)).toBe(true);
  });

  it('tells listeners once, and not the client that asked', async () => {
    const { runs, id } = await plannedRun();
    const heard: unknown[] = [];
    tasks.onChange((change) => heard.push(change.origin));
    make(runs, { id, titles: ['One', 'Two', 'Three'] }, 'window');
    expect(heard).toEqual(['window']);
  });

  it('refuses an empty title or a run that does not exist', async () => {
    const { runs, id } = await plannedRun();
    expect(() => make(runs, { id, titles: ['One', '  '] })).toThrow(
      'Give each task a title.',
    );
    expect(() => make(runs, { id, titles: [] })).toThrow();
    const before = tasks.list().length;
    expect(() =>
      make(runs, {
        id: '00000000-0000-4000-8000-000000000000',
        titles: ['One'],
      }),
    ).toThrow();
    expect(tasks.list()).toHaveLength(before);
  });

  it('lists the run among the runs of each task it made', async () => {
    const { runs, id } = await plannedRun();
    const [task] = make(runs, { id, titles: ['One'] });
    expect(runs.list({ taskId: task!.id }).map((run) => run.id)).toEqual([id]);
    expect(runs.list({ taskId: task!.id, projectId })).toHaveLength(1);
    // A task made by hand lists none of them.
    const other = tasks.add('By hand', { projectId });
    expect(runs.list({ taskId: other.id })).toEqual([]);
  });

  it('keeps the tasks when the run is deleted', async () => {
    const { runs, id } = await plannedRun();
    const [task] = make(runs, { id, titles: ['One'] });
    database.db.delete(agentRuns).where(eq(agentRuns.id, id)).run();
    expect(tasks.get(task!.id).fromRun).toBeNull();
  });

  it('is taken back by one delete, and restores with its link', async () => {
    const { runs, id } = await plannedRun();
    const [epic] = make(runs, {
      id,
      titles: ['One', 'Two'],
      epic: 'Plan',
    });
    const bulk = new BulkTaskChanges({ db: database.db, tasks });
    const ids = TaskBulkMethods['tasks.deleteMany'].params.parse({
      ids: [epic!.id],
    }).ids;
    const { trashed } = bulk.delete(ids);
    expect(tasks.list().filter((task) => task.fromRun === id)).toEqual([]);
    tasks.trash.untrash(trashed);
    expect(tasks.list().filter((task) => task.fromRun === id)).toHaveLength(3);
  });

  it('restores a task whose run was deleted meanwhile without its link', async () => {
    const { runs, id } = await plannedRun();
    const [task] = make(runs, { id, titles: ['One'] });
    const { trashed } = new BulkTaskChanges({
      db: database.db,
      tasks,
    }).delete([task!.id]);
    database.db.delete(agentRuns).where(eq(agentRuns.id, id)).run();
    tasks.trash.untrash(trashed);
    expect(tasks.get(task!.id).fromRun).toBeNull();
  });
});
