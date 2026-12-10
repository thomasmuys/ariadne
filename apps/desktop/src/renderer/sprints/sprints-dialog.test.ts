// @vitest-environment happy-dom
import type { Sprint } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { FILTERS_KEY } from '../task-fields.ts';
import { setup, task } from '../tasks-test-setup.ts';

const TODAY = '2026-12-16';
const SPRINT: Sprint = {
  id: '00000000-0000-4000-a000-000000000099',
  name: 'Sprint 1',
  startDate: '2026-12-14',
  endDate: '2026-12-27',
  closedAt: null,
};

/** A task view with three tasks in Sprint 1, one of them done. */
async function sprintView(stored = new Map<string, string>()) {
  const tasks = [
    { ...task('Ship', 'done', 0), sprintId: SPRINT.id },
    { ...task('Test', 'doing', 0), sprintId: SPRINT.id },
    { ...task('Write', 'todo', 0), sprintId: SPRINT.id },
    task('Someday', 'todo', 1),
  ];
  const t = setup(tasks, stored, { today: () => TODAY });
  t.setSprints([SPRINT]);
  await t.view.show();
  const opener = [...t.root.querySelectorAll('button')].find(
    (b) => b.textContent === 'Sprints',
  )!;
  const dialog = t.root.querySelector<HTMLElement>('.sprints-backdrop')!;
  const click = (text: string) =>
    [...dialog.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === text && !b.closest('[hidden]'))!
      .click();
  return { ...t, tasks, opener, dialog, click };
}

describe('sprints dialog', () => {
  it('closes a sprint and carries the unfinished tasks into a new one', async () => {
    const t = await sprintView();
    t.opener.click();
    expect(t.dialog.hidden).toBe(false);
    const row = t.dialog.querySelector('.sprint-row')!;
    expect(row.textContent).toContain('Sprint 1');
    expect(row.textContent).toContain('Current');
    expect(row.textContent).toContain('1 of 3 done');

    t.click('Close sprint…');
    expect(t.dialog.querySelector('.sprint-close h2')!.textContent).toBe(
      'Close Sprint 1?',
    );
    expect(t.dialog.querySelector('.sprint-close p')!.textContent).toContain(
      '2 of 3 tasks are not done.',
    );
    const carry = t.dialog.querySelector<HTMLSelectElement>('.sprint-carry')!;
    // No sprint planned after it: a new one is offered first.
    expect(carry.value).toBe('new');
    t.click('Close sprint');
    await t.settle();
    await t.settle();

    const created = t.calls.find((c) => c.method === 'sprints.create')!;
    expect(created.params).toEqual({
      name: 'Sprint 2',
      startDate: '2026-12-28',
      endDate: '2027-01-10',
    });
    const closing = t.calls.find((c) => c.method === 'sprints.close')!;
    expect(closing.params).toEqual({
      id: SPRINT.id,
      carryTo: '00000000-0000-4000-a000-000000000002',
    });
    expect(t.dialog.querySelector('[role="status"]')!.textContent).toBe(
      'Sprint 1 closed; 2 tasks moved to Sprint 2.',
    );
    // Back at the list, which shows Sprint 1 as closed.
    expect(t.dialog.querySelector('.sprints-closed summary')!.textContent).toBe(
      'Closed sprints (1)',
    );
  });

  it('closes a sprint into the backlog', async () => {
    const t = await sprintView();
    t.opener.click();
    t.click('Close sprint…');
    t.dialog.querySelector<HTMLSelectElement>('.sprint-carry')!.value = '';
    t.click('Close sprint');
    await t.settle();
    expect(t.calls.some((c) => c.method === 'sprints.create')).toBe(false);
    expect(t.calls.find((c) => c.method === 'sprints.close')!.params).toEqual({
      id: SPRINT.id,
      carryTo: null,
    });
  });

  it('plans the next sprint after the last one', async () => {
    const t = await sprintView();
    t.opener.click();
    const name =
      t.dialog.querySelector<HTMLInputElement>('.sprint-name-field')!;
    expect(name.value).toBe('Sprint 2');
    name.value = 'Polish';
    t.dialog.querySelector<HTMLInputElement>('.sprint-end')!.value =
      '2026-12-20';
    t.click('Add sprint');
    expect(
      t.dialog.querySelector('.sprint-form [role="alert"]')!.textContent,
    ).toBe('A sprint must end on or after the day it starts.');
    t.dialog.querySelector<HTMLInputElement>('.sprint-end')!.value =
      '2027-01-03';
    t.click('Add sprint');
    await t.settle();
    expect(t.calls.find((c) => c.method === 'sprints.create')!.params).toEqual({
      name: 'Polish',
      startDate: '2026-12-28',
      endDate: '2027-01-03',
    });
    expect(
      [...t.dialog.querySelectorAll('.sprint-name > span:first-child')].map(
        (s) => s.textContent,
      ),
    ).toEqual(['Sprint 1', 'Polish']);
  });

  it('closes on Escape and gives the focus back', async () => {
    const t = await sprintView();
    t.opener.click();
    t.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(t.opener);
  });
});

describe('sprints in the task view', () => {
  it('shows only the current sprint', async () => {
    const stored = new Map([
      [FILTERS_KEY, JSON.stringify({ sprint: 'current' })],
    ]);
    const t = await sprintView(stored);
    expect(t.rows('todo')).toEqual(['Write']);
    const filter = t.root.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter by sprint"]',
    )!;
    expect(filter.value).toBe('current');
    expect(filter.selectedOptions[0]!.textContent).toBe(
      'Current sprint (Sprint 1)',
    );
    filter.value = 'none';
    filter.dispatchEvent(new Event('change'));
    expect(t.rows('todo')).toEqual(['Someday']);
  });

  it('drops a filter on a sprint that is gone', async () => {
    const stored = new Map([
      [
        FILTERS_KEY,
        JSON.stringify({ sprint: '00000000-0000-4000-a000-000000000777' }),
      ],
    ]);
    const t = await sprintView(stored);
    expect(
      t.root.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by sprint"]',
      )!.value,
    ).toBe('any');
    expect(JSON.parse(stored.get(FILTERS_KEY)!)).toMatchObject({
      sprint: 'any',
    });
  });

  it('pulls a task into a sprint from its detail', async () => {
    const t = await sprintView();
    t.rowOf('Someday').querySelector<HTMLButtonElement>('.task-open')!.click();
    await t.settle();
    const select = t.root.querySelector<HTMLSelectElement>(
      '.task-sprint-select',
    )!;
    expect(select.value).toBe('');
    select.value = SPRINT.id;
    select.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.setFields')!.params).toEqual(
      { id: t.tasks[3]!.id, sprintId: SPRINT.id },
    );
  });
});
