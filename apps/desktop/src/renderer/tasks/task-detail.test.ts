// @vitest-environment happy-dom
import type { AgentRun, Project, TaskStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { LAYOUT_KEY } from './tasks-context.ts';
import { drag, pressStatus, setup, task } from './tasks-test-setup.ts';

afterEach(() => vi.useRealTimers());

describe('epics and subtasks', () => {
  /** An epic with two tasks, one of them with a subtask, and a loose task. */
  function tree() {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const damage = { ...task('Damage', 'done', 0), parentId: epic.id };
    const draw = { ...task('Draw boxes', 'todo', 1), parentId: hit.id };
    const loose = task('Menu music', 'todo', 2);
    return {
      epic,
      hit,
      damage,
      draw,
      loose,
      all: [epic, hit, damage, draw, loose],
    };
  }
  const progress = (el: Element) =>
    el.querySelector('.task-progress')?.textContent ?? '';

  it('shows the epic badge, the parent and progress on rows and cards', async () => {
    const { all, hit } = tree();
    const t = setup(all);
    await t.view.show();
    const epicRow = t.rowOf('Combat');
    expect(epicRow.querySelector('.task-kind')!.textContent).toBe('Epic');
    expect(progress(epicRow)).toContain('1/2');
    expect(progress(epicRow)).toContain('1 of 2 tasks done');
    const hitRow = t.rowOf('Hit boxes');
    expect(progress(hitRow)).toContain('0 of 1 subtasks done');
    const parent = hitRow.querySelector<HTMLButtonElement>('.task-parent')!;
    expect(parent.getAttribute('aria-label')).toMatch(/^In epic T-\d+ Combat/);
    expect(
      t.rowOf('Draw boxes').querySelector('.task-parent')!.textContent,
    ).toBe(`${hit.key} Hit boxes`);
    expect(t.rowOf('Menu music').querySelector('.task-tree')).toBeNull();

    // The parent chip opens the parent.
    parent.click();
    await t.settle();
    expect(
      t.root.querySelector<HTMLTextAreaElement>('.task-detail-title')!.value,
    ).toBe('Combat');

    t.view.hide();
    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    await t.view.show();
    expect(progress(t.cardOf('Combat'))).toContain('1/2');
    expect(t.cardOf('Hit boxes').querySelector('.task-parent')).not.toBeNull();
  });

  // Voice control finds the button by the words it shows (axe's
  // label-content-name-mismatch), so its name starts with them.
  it('names the open task’s due button by the words it shows', async () => {
    const { all, epic } = tree();
    const t = setup(all);
    await t.view.show(epic.id);
    const due = t.root.querySelector<HTMLButtonElement>(
      '[data-focus-key="detail:due"]',
    )!;
    expect(due.textContent).toBe('No date');
    expect(due.getAttribute('aria-label')).toBe(
      `No date, ${epic.key} due date`,
    );
  });

  it('lists subtasks in the open task, adds one and fills the progress', async () => {
    const { all, epic } = tree();
    const t = setup(all);
    await t.view.show(epic.id);
    const section = t.root.querySelector<HTMLElement>('.task-subtasks')!;
    expect(section.hidden).toBe(false);
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (1 of 2 done)',
    );
    expect(
      [...section.querySelectorAll('li .task-subtask-open')].map(
        (b) => b.textContent,
      ),
    ).toEqual([
      expect.stringMatching(/Hit boxes$/),
      expect.stringMatching(/Damage$/),
    ]);

    const add = section.querySelector<HTMLInputElement>('.new-subtask')!;
    expect(add.placeholder).toMatch(/task to this epic/);
    add.value = 'Knockback';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.create',
      params: { title: 'Knockback', parentId: epic.id },
    });
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (1 of 3 done)',
    );

    // Finishing one from the list moves the bar.
    pressStatus(
      [...section.querySelectorAll('li')].find((li) =>
        li.textContent.includes('Knockback'),
      )!,
    );
    await t.settle();
    expect(section.querySelector('h2')!.textContent).toBe(
      'Tasks (2 of 3 done)',
    );
    expect(section.querySelector<HTMLProgressElement>('progress')!.value).toBe(
      2,
    );
  });

  it('hides the subtask field on a subtask, which cannot hold any', async () => {
    const { all, draw } = tree();
    const t = setup(all);
    await t.view.show(draw.id);
    expect(t.root.querySelector<HTMLElement>('.task-subtasks')!.hidden).toBe(
      true,
    );
  });

  it('asks what to do with open subtasks when a parent is finished', async () => {
    const { all, epic, hit, draw } = tree();
    const t = setup(all);
    await t.view.show();
    const finish = (title: string) => pressStatus(t.rowOf(title));
    const dialog = t.root.querySelector<HTMLElement>('.subtasks-confirm')!;
    const button = (text: string) =>
      [...dialog.querySelectorAll('button')].find(
        (b) => b.textContent === text,
      )!;

    // Cancel: nothing moves and the circle still says To do.
    finish('Hit boxes');
    expect(dialog.hidden).toBe(false);
    expect(dialog.textContent).toContain(
      `${hit.key} Hit boxes has 1 open subtask.`,
    );
    expect(
      t.rowOf('Hit boxes').querySelector<Picker>('.task-status-mark')!.value,
    ).toBe('todo');
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await t.settle();
    expect(dialog.hidden).toBe(true);
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);
    expect(t.rows('done')).toEqual(['Damage']);

    // Leave them open.
    finish('Hit boxes');
    button('Leave it open').click();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { id: hit.id, status: 'done', subtasks: 'open' },
    });
    expect(t.rows('done')).toEqual(['Damage', 'Hit boxes']);
    expect(t.rows('todo')).toContain('Draw boxes');

    // Finish it too, from the epic: its open subtask goes with it.
    finish('Combat');
    expect(dialog.textContent).toContain('has 1 open task.');
    button('Finish it too').click();
    await t.settle();
    expect(t.rows('done')).toEqual([
      'Damage',
      'Hit boxes',
      'Combat',
      'Draw boxes',
    ]);
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { id: epic.id, status: 'done', subtasks: 'done' },
    });
    expect(t.rows('todo')).toEqual(['Menu music']);
    expect(t.rows('done')).toContain('Draw boxes');
    expect(draw.status).toBe('todo');
    expect(t.errors).toEqual([]);
  });

  it('makes a task an epic and moves a task into one from the open task', async () => {
    const { all, loose, epic } = tree();
    const t = setup(all);
    await t.view.show(loose.id);
    const parent = t.root.querySelector<Picker>('.task-parent-select')!;
    const options = [...parent.choices].map((o) => o.text);
    // The epic and tasks at the top, but never a subtask.
    expect(options).toContain(`Epic ${epic.key} Combat`);
    expect(options.some((o) => o.includes('Draw boxes'))).toBe(false);
    parent.value = epic.id;
    parent.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, parentId: epic.id },
    });
    expect(t.root.querySelector<Picker>('.task-parent-select')!.value).toBe(
      epic.id,
    );

    const kind = t.root.querySelector<Picker>('.task-kind-select')!;
    kind.value = 'epic';
    kind.dispatchEvent(new Event('change'));
    await t.settle();
    // An epic sits at the top, so it leaves the epic it was in.
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, kind: 'epic', parentId: null },
    });
    expect(t.root.querySelector<Picker>('.task-parent-select')!.disabled).toBe(
      true,
    );
  });

  it('refuses to make an epic a task while its tasks have subtasks', async () => {
    const { all, epic } = tree();
    const t = setup(all);
    await t.view.show(epic.id);
    const task = [
      ...t.root.querySelector<Picker>('.task-kind-select')!.choices,
    ].find((o) => o.value === 'task')!;
    expect(task.disabled).toBe(true);
    expect(task.title).toMatch(/only an epic/);
  });

  it('filters by epic and groups the board by epic', async () => {
    const { all, epic } = tree();
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(all, stored);
    await t.view.show();
    const epicFilter = t.root.querySelector<Picker>(
      '[aria-label="Filter by epic"]',
    )!;
    epicFilter.value = epic.id;
    epicFilter.dispatchEvent(new Event('change'));
    expect([
      ...t.cards('todo'),
      ...t.cards('doing'),
      ...t.cards('done'),
    ]).toEqual(['Hit boxes', 'Draw boxes', 'Combat', 'Damage']);
    epicFilter.value = 'none';
    epicFilter.dispatchEvent(new Event('change'));
    expect(t.cards('todo')).toEqual(['Menu music']);
    epicFilter.value = 'any';
    epicFilter.dispatchEvent(new Event('change'));

    const group = t.root.querySelector<Picker>('[aria-label="Grouping"]')!;
    expect(group.hidden).toBe(false);
    group.value = 'epic';
    group.dispatchEvent(new Event('change'));
    const lanes = [...t.root.querySelectorAll<HTMLElement>('.task-lane')];
    expect(lanes.map((l) => l.querySelector('h2')!.textContent)).toEqual([
      `${epic.key}Combat`,
      'No epic',
    ]);
    const cardsIn = (lane: HTMLElement, status: TaskStatus) =>
      [
        ...lane.querySelectorAll(
          `.task-column[data-status="${status}"] .task-card-title`,
        ),
      ].map((el) => el.textContent);
    // The epic is the row, not a card in it.
    expect(cardsIn(lanes[0]!, 'todo')).toEqual(['Hit boxes', 'Draw boxes']);
    expect(cardsIn(lanes[0]!, 'doing')).toEqual([]);
    expect(cardsIn(lanes[1]!, 'todo')).toEqual(['Menu music']);
    expect(progress(lanes[0]!.querySelector('.task-lane-head')!)).toContain(
      '1/2',
    );
    expect(JSON.parse(t.stored.get('ariadne.tasks.filters')!)).toMatchObject({
      group: 'epic',
    });

    // A card only moves within its row.
    drag('dragstart', t.cardOf('Menu music'));
    const epicDone = lanes[0]!.querySelector(
      '.task-column[data-status="done"] ul',
    )!;
    expect(drag('dragover', epicDone, 5).defaultPrevented).toBe(false);
    const ownDoing = lanes[1]!.querySelector(
      '.task-column[data-status="doing"] ul',
    )!;
    expect(drag('dragover', ownDoing, 5).defaultPrevented).toBe(true);
    drag('drop', ownDoing, 5);
    drag('dragend', t.cardOf('Menu music'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'doing' },
    });
  });

  it('keeps the row of an epic the filters hide when its tasks still show', async () => {
    const { all, epic, hit } = tree();
    const t = setup(
      all.map((x) =>
        x.id === hit.id ? { ...x, priority: 'high' as const } : x,
      ),
      new Map([
        [LAYOUT_KEY, 'board'],
        [
          'ariadne.tasks.filters',
          JSON.stringify({ priority: 'high', group: 'epic' }),
        ],
      ]),
    );
    await t.view.show();
    const lanes = [...t.root.querySelectorAll<HTMLElement>('.task-lane')];
    expect(lanes.map((l) => l.dataset.lane)).toEqual([epic.id]);
    expect(t.cards('todo')).toEqual(['Hit boxes']);
  });

  it('takes the tasks inside a deleted parent to the trash with it', async () => {
    const { all, hit, draw } = tree();
    const t = setup(all);
    await t.view.show();
    const del = t
      .rowOf('Hit boxes')
      .querySelector<HTMLButtonElement>(`[aria-label="Delete ${hit.key}"]`)!;
    del.click();
    del.click();
    await t.settle();
    expect(t.rows('todo')).not.toContain('Draw boxes');
    expect(t.errors).toEqual([]);
    expect(draw.parentId).toBe(hit.id);
  });

  it('drops the subtasks question when the view is hidden', async () => {
    const { all } = tree();
    const t = setup(all);
    await t.view.show();
    pressStatus(t.rowOf('Hit boxes'));
    const dialog = t.root.querySelector<HTMLElement>('.subtasks-confirm')!;
    expect(dialog.hidden).toBe(false);
    expect(t.root.querySelector<HTMLElement>('.task-list')!.inert).toBe(true);
    t.view.hide();
    await t.settle();
    expect(dialog.hidden).toBe(true);
    expect(t.root.querySelector<HTMLElement>('.task-list')!.inert).toBe(false);
    expect(t.calls.some((c) => c.method === 'tasks.move')).toBe(false);
  });
});

describe('Claude Code runs of a task', () => {
  const PROJECT = '00000000-0000-4000-8000-0000000000f1';
  const project = (folders: string[]) =>
    ({
      id: PROJECT,
      name: 'Game',
      icon: '',
      position: 0,
      folders: folders.map((path) => ({ path, missing: false })),
      createdAt: '2026-12-09T00:00:00.000Z',
      updatedAt: '2026-12-09T00:00:00.000Z',
    }) as Project;
  const run = (taskId: string, fields: Partial<AgentRun> = {}): AgentRun => ({
    id: '00000000-0000-4000-8000-0000000000e1',
    projectId: PROJECT,
    taskId,
    folder: '/work/game',
    title: 'Work on the jump',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'running',
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
    endedAt: null,
    ...fields,
  });

  it('lists the open task’s runs, starts one and opens one', async () => {
    const jump = { ...task('Jump', 'todo', 0), projectId: PROJECT };
    const startRun = vi.fn();
    const openRun = vi.fn();
    const t = setup([jump], undefined, {
      projects: () => [project(['/work/game'])],
      startRun,
      openRun,
    });
    t.runs.set(jump.id, [run(jump.id)]);
    await t.view.show(jump.id);
    await t.settle();
    const section = t.root.querySelector<HTMLElement>('.task-runs')!;
    expect(section.hidden).toBe(false);
    const titles = () =>
      [...section.querySelectorAll('.run-link-title')].map(
        (e) => e.textContent,
      );
    expect(titles()).toEqual(['Work on the jump']);
    const start = section.querySelector<HTMLButtonElement>('.task-run-start')!;
    expect(start.disabled).toBe(false);
    start.click();
    expect(startRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: jump.id }),
    );
    section.querySelector<HTMLElement>('.run-link')!.click();
    expect(openRun).toHaveBeenCalledWith(run(jump.id).id);

    // A run the host reports finishing updates the list.
    t.emit({
      type: 'event',
      event: 'runs.changed',
      data: {
        run: run(jump.id, {
          status: 'done',
          updatedAt: '2026-12-09T11:00:00.000Z',
        }),
      },
    });
    expect(section.querySelector('.run-badge')!.textContent).toBe('Done');
  });

  it('says why a run cannot start from a task outside a project', async () => {
    const loose = task('Loose', 'todo', 0);
    const t = setup([loose], undefined, {
      projects: () => [project([])],
      startRun: vi.fn(),
    });
    await t.view.show(loose.id);
    await t.settle();
    const section = t.root.querySelector<HTMLElement>('.task-runs')!;
    expect(
      section.querySelector<HTMLButtonElement>('.task-run-start')!.disabled,
    ).toBe(true);
    expect(section.querySelector('.task-runs-hint')!.textContent).toMatch(
      /project with a linked folder/,
    );
  });

  it('has no runs section without a way to start one', async () => {
    const jump = task('Jump', 'todo', 0);
    const t = setup([jump]);
    await t.view.show(jump.id);
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-runs')!.hidden).toBe(true);
    expect(t.calls.some((c) => c.method === 'runs.list')).toBe(false);
  });
});
