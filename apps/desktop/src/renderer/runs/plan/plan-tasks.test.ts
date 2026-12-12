// @vitest-environment happy-dom
import type { AgentRun, Project, RunEvent, Task } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../../notice.ts';
import type { RunsContext } from '../parts/context.ts';
import { createPlanTasks, type PlanTaskLinks } from './plan-tasks.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';
const PROJECT = '00000000-0000-4000-8000-000000000001';
const AT = '2026-12-11T10:00:00.000Z';

const run = (fields: Partial<AgentRun> = {}) =>
  ({
    id: RUN,
    projectId: PROJECT,
    title: 'Plan the scores table',
    status: 'done',
    pending: [],
    ...fields,
  }) as AgentRun;

let next = 1;
const said = (text: string): RunEvent => ({
  id: next++,
  runId: RUN,
  at: AT,
  kind: 'text',
  text,
});
const user = (text: string): RunEvent => ({
  id: next++,
  runId: RUN,
  at: AT,
  kind: 'user',
  text,
});

const PLAN =
  'The plan:\n\n1. Add the table\n2. Show the scores\n3. Write tests';

function task(n: number, fields: Partial<Task> = {}): Task {
  return {
    id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
    key: `T-${n}`,
    title: `Task ${n}`,
    status: 'todo',
    kind: 'task',
    fromRun: RUN,
    ...fields,
  } as Task;
}

function setup({ connected = true } = {}) {
  document.body.replaceChildren();
  const notices: { text: string; action: NoticeAction | undefined }[] = [];
  const errors: unknown[] = [];
  let answer: (value: unknown) => void = () => {};
  const call = vi.fn(
    (method: string, params: unknown) =>
      new Promise((resolve) => {
        void method;
        void params;
        answer = resolve;
      }),
  );
  const context = {
    api: { call },
    projects: () => [{ id: PROJECT, name: 'Game' } as Project],
    archivedProjects: () => [],
    onNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, action }),
    onError: (error: unknown) => errors.push(error),
    connected,
  } as unknown as RunsContext;
  let windowTasks: Task[] = [];
  const links: PlanTaskLinks = {
    tasks: () => windowTasks,
    takeTasks: vi.fn((made: readonly Task[]) => {
      windowTasks = [...windowTasks, ...made];
    }),
    reloadTasks: vi.fn(async () => {
      windowTasks = [];
    }),
    openTask: vi.fn(),
  };
  const plan = createPlanTasks({ context, links });
  document.body.append(plan.element, plan.dialog);
  const q = <E extends Element = HTMLElement>(selector: string) =>
    document.querySelector<E>(selector);
  const makeButton = () =>
    [...document.querySelectorAll('.run-plan-make button')][0] as
      HTMLButtonElement | undefined;
  return {
    plan,
    call,
    links,
    notices,
    errors,
    q,
    makeButton,
    answer: (value: unknown) => answer(value),
    setTasks: (list: Task[]) => (windowTasks = list),
    rows: () => [...document.querySelectorAll<HTMLLIElement>('.plan-step')],
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  next = 1;
});

describe('Make tasks', () => {
  it('offers to make tasks once a run ends with a list', () => {
    const t = setup();
    t.plan.render(run({ status: 'running' }));
    t.plan.heard([user('Plan it'), said(PLAN)]);
    expect(t.plan.element.hidden).toBe(true);
    t.plan.render(run());
    expect(t.plan.element.hidden).toBe(false);
    expect(t.q('.run-plan-make')?.textContent).toContain(
      'Turn the 3 steps of this plan into tasks.',
    );
    // A reply starts a new turn: its plan is still to come.
    t.plan.heard([user('Shorter, please')]);
    expect(t.plan.element.hidden).toBe(true);
    t.plan.heard([said('Nothing to list.')]);
    expect(t.plan.element.hidden).toBe(true);
  });

  it('shows nothing without the window’s tasks', () => {
    document.body.replaceChildren();
    const plan = createPlanTasks({
      context: {} as RunsContext,
      links: undefined,
    });
    plan.render(run());
    plan.heard([said(PLAN)]);
    expect(plan.element.hidden).toBe(true);
    expect(plan.open()).toBe(false);
  });

  it('previews a task per step, to edit and untick, and makes them', async () => {
    const t = setup();
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    t.makeButton()!.click();
    expect(t.plan.dialog.hidden).toBe(false);
    expect(t.q('.plan-tasks .hint')?.textContent).toContain('in Game');
    const rows = t.rows();
    expect(rows.map((row) => row.querySelector('input.field')!)).toHaveLength(
      3,
    );
    expect(document.activeElement).toBe(rows[0]!.querySelector('input.field'));
    rows[1]!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    rows[2]!.querySelector<HTMLInputElement>('input.field')!.value =
      'Write the tests';
    const submit = t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!;
    expect(submit.textContent).toBe('Make 2 tasks');
    submit.click();
    expect(t.call).toHaveBeenCalledWith('runs.makeTasks', {
      id: RUN,
      titles: ['Add the table', 'Write the tests'],
      epic: null,
    });
    expect(submit.textContent).toBe('Making tasks…');
    const made = [
      task(1, { title: 'Add the table' }),
      task(2, { title: 'Write the tests' }),
    ];
    t.answer({ tasks: made });
    await settle();
    expect(t.plan.dialog.hidden).toBe(true);
    expect(t.links.takeTasks).toHaveBeenCalledWith(made);
    expect(document.activeElement).toBe(t.makeButton());
    expect(t.notices.at(-1)?.text).toBe('Made 2 tasks.');
    // The run lists what it made, each opening its task.
    const listed = [
      ...document.querySelectorAll<HTMLButtonElement>('.run-plan-task'),
    ];
    expect(listed.map((b) => b.textContent)).toEqual([
      'T-1Add the table',
      'T-2Write the tests',
    ]);
    expect(t.q('.run-plan h3')?.textContent).toBe('Tasks from this run (2)');
    listed[1]!.click();
    expect(t.links.openTask).toHaveBeenCalledWith(made[1]!.id);
  });

  it('puts them in a new epic, which one undo takes back', async () => {
    const t = setup();
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    expect(t.plan.open()).toBe(true);
    const epicTick = t.q<HTMLInputElement>('#plan-epic')!;
    const epicTitle = t.q<HTMLInputElement>('.plan-epic-title')!;
    expect(epicTitle.disabled).toBe(true);
    expect(epicTitle.value).toBe('Plan the scores table');
    epicTick.click();
    expect(epicTitle.disabled).toBe(false);
    t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.click();
    expect(t.call.mock.calls[0]?.[1]).toMatchObject({
      epic: 'Plan the scores table',
    });
    const epic = task(1, { kind: 'epic', title: 'Plan the scores table' });
    t.answer({ tasks: [epic, task(2), task(3), task(4)] });
    await settle();
    const notice = t.notices.at(-1)!;
    expect(notice.text).toBe('Made 3 tasks in the epic T-1.');
    expect(t.q('.run-plan-task .run-plan-state')?.textContent).toBe('Epic');
    notice.action!.run();
    expect(t.call).toHaveBeenLastCalledWith('tasks.deleteMany', {
      ids: [epic.id],
    });
    t.answer({ deleted: [], trashed: [] });
    await settle();
    expect(t.links.reloadTasks).toHaveBeenCalled();
    expect(t.notices.at(-1)?.text).toBe('Moved the 3 tasks to the trash.');
    expect(t.q('.run-plan h3')?.hidden).toBe(true);
  });

  it('asks for a title rather than making an empty task', () => {
    const t = setup();
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    t.plan.open();
    const title = t.rows()[1]!.querySelector<HTMLInputElement>('input.field')!;
    title.value = '  ';
    t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.click();
    expect(t.q('.plan-problem')?.textContent).toBe(
      'Give each task a title, or untick it.',
    );
    expect(document.activeElement).toBe(title);
    expect(t.call).not.toHaveBeenCalled();
  });

  it('says what went wrong and keeps the preview', async () => {
    const t = setup();
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    t.plan.open();
    t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.click();
    t.answer(Promise.reject(new Error('Run not found')));
    await settle();
    expect(t.plan.dialog.hidden).toBe(false);
    expect(t.q('.plan-problem')?.textContent).toContain('Run not found');
    expect(
      t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.disabled,
    ).toBe(false);
  });

  it('waits for the connection', () => {
    const t = setup({ connected: false });
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    t.plan.open();
    t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.click();
    expect(t.q('.plan-problem')?.textContent).toContain('not connected');
    expect(t.call).not.toHaveBeenCalled();
  });

  it('offers the plan Claude Code asks to approve', () => {
    const t = setup();
    const request = { requestId: RUN, input: '{}', at: AT };
    t.plan.heard([said(PLAN)]);
    t.plan.render(
      run({ status: 'waiting', pending: [{ ...request, tool: 'Bash' }] }),
    );
    expect(t.plan.element.hidden).toBe(true);
    t.plan.render(
      run({
        status: 'waiting',
        pending: [{ ...request, tool: 'ExitPlanMode' }],
      }),
    );
    expect(t.plan.element.hidden).toBe(false);
  });

  it('still takes tasks made after Escape closed the preview', async () => {
    const t = setup();
    t.plan.render(run());
    t.plan.heard([said(PLAN)]);
    t.plan.open();
    t.q<HTMLButtonElement>('.plan-tasks button[type=submit]')!.click();
    t.plan.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.plan.dialog.hidden).toBe(true);
    t.answer({ tasks: [task(1)] });
    await settle();
    expect(t.plan.dialog.hidden).toBe(true);
    expect(t.links.takeTasks).toHaveBeenCalledWith([task(1)]);
    expect(t.notices.at(-1)?.text).toBe('Made 1 task.');
  });

  it('lists tasks other windows made from the run as they change', () => {
    const t = setup();
    t.plan.render(run({ status: 'running' }));
    expect(t.plan.element.hidden).toBe(true);
    t.setTasks([
      task(7, { status: 'done' }),
      task(8, { fromRun: null }),
      task(9, { status: 'doing' }),
    ]);
    t.plan.tasksChanged();
    expect(t.plan.element.hidden).toBe(false);
    expect(
      [...document.querySelectorAll('.run-plan-task')].map(
        (b) => b.textContent,
      ),
    ).toEqual(['T-7Task 7Done', 'T-9Task 9In progress']);
  });
});
