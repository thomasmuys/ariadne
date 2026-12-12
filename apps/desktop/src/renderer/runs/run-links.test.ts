// @vitest-environment happy-dom
import type { AgentRun, HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createRunLinks } from './run-links.ts';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-0000000000c1';
const OTHER_TASK = '00000000-0000-4000-8000-0000000000c2';

let n = 0;
function makeRun(fields: Partial<AgentRun> = {}): AgentRun {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    projectId: PROJECT,
    taskId: TASK,
    folder: '/work/game',
    title: `Run ${n}`,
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
    // Read only while it waits, as a waiting run always asks something.
    pending: [
      {
        requestId: '00000000-0000-4000-8000-0000000000f1',
        tool: 'Bash',
        input: '{}',
        at: '2026-12-09T10:00:00.000Z',
      },
    ],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: new Date(Date.UTC(2026, 11, 9, 10, n)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 9, 10, n)).toISOString(),
    endedAt: null,
    ...fields,
  };
}

const at = () => new Date(Date.UTC(2026, 11, 9, 11, n++)).toISOString();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(lists: AgentRun[][], limit?: number) {
  const listeners = new Set<(event: HostEvent) => void>();
  const answers: ((runs: AgentRun[]) => void)[] = [];
  const api = {
    call: vi.fn(
      () =>
        new Promise<AgentRun[]>((resolve) => {
          answers.push(resolve);
        }),
    ),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const openRun = vi.fn();
  const links = createRunLinks({
    api: api as never,
    openRun,
    label: 'Runs',
    empty: 'No runs yet.',
    ...(limit === undefined ? {} : { limit }),
  });
  document.body.replaceChildren(links.element);
  const changed = (run: AgentRun) => {
    for (const listener of listeners)
      listener({ type: 'event', event: 'runs.changed', data: { run } });
  };
  const answer = (i: number) => answers[i]!(lists[i] ?? []);
  const titles = () =>
    [...links.element.querySelectorAll('.run-link-title')].map(
      (e) => e.textContent,
    );
  return { links, api, openRun, changed, answer, titles, listeners };
}

describe('run links', () => {
  it('asks the host for the runs that need a look, and orders them by attention', async () => {
    const since = '2026-12-09T20:00:00.000Z';
    const ended = makeRun({
      title: 'Ended',
      status: 'done',
      endedAt: '2026-12-10T03:00:00.000Z',
    });
    const asks = makeRun({ title: 'Asks', status: 'waiting' });
    const t = setup([[ended, asks]]);
    const shown = t.links.show({ attentionSince: since });
    expect(t.api.call).toHaveBeenCalledWith('runs.attention', { since });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual(['Asks', 'Ended']);
    // A run that comes to need a look joins; one that no longer does leaves.
    t.changed({ ...makeRun({ title: 'Now asks' }), status: 'waiting' });
    t.changed({ ...asks, status: 'running' });
    expect(t.titles()).toEqual(['Now asks', 'Ended']);
    // The same visit again only redraws; a later visit is another list.
    await t.links.show({ attentionSince: since });
    expect(t.api.call).toHaveBeenCalledTimes(1);
    const later = t.links.show({ attentionSince: '2026-12-10T04:00:00.000Z' });
    expect(t.api.call).toHaveBeenCalledTimes(2);
    t.answer(1);
    await later;
  });

  it('drops runs that left the host answer after a reconnect, keeping changes pushed meanwhile', async () => {
    const since = '2026-12-09T20:00:00.000Z';
    const answered = makeRun({
      title: 'Answered while away',
      status: 'waiting',
    });
    const asks = makeRun({ title: 'Still asks', status: 'waiting' });
    const late = makeRun({
      title: 'Asks during the refresh',
      status: 'running',
    });
    const t = setup([
      [answered, asks],
      [asks, late],
    ]);
    const shown = t.links.show({ attentionSince: since });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual(['Answered while away', 'Still asks']);
    const refreshed = t.links.refresh();
    // Pushed after the request went out: newer than the answer's copy.
    t.changed({
      ...late,
      status: 'waiting',
      updatedAt: '2026-12-10T09:00:00.000Z',
    });
    t.answer(1);
    await refreshed;
    expect(t.titles()).toEqual(['Still asks', 'Asks during the refresh']);
  });

  it('asks again when what waits changes, so a run marked done leaves', async () => {
    const since = '2026-12-09T20:00:00.000Z';
    const review = makeRun({
      title: 'Review',
      status: 'done',
      review: 'pending',
      endedAt: '2026-12-09T12:00:00.000Z',
    });
    const t = setup([[review], []]);
    const shown = t.links.show({ attentionSince: since });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual(['Review']);
    for (const listener of t.listeners)
      listener({
        type: 'event',
        event: 'needsYou.changed',
        data: { count: 0, byProject: {} },
      });
    expect(t.api.call).toHaveBeenCalledTimes(2);
    t.answer(1);
    await flush();
    expect(t.titles()).toEqual([]);
  });

  it('follows runs as they come to need a look and stop needing one', async () => {
    const t = setup([[]]);
    const shown = t.links.show({ attentionSince: '2026-12-09T20:00:00.000Z' });
    t.answer(0);
    await shown;
    t.changed(makeRun({ title: 'Working', status: 'running' }));
    const asks = makeRun({ title: 'Asks', status: 'waiting' });
    t.changed(asks);
    expect(t.titles()).toEqual(['Asks']);
    // Once held, it stays to hear that it no longer needs a look.
    t.changed({
      ...asks,
      status: 'running',
      updatedAt: '2026-12-10T09:00:00.000Z',
    });
    expect(t.titles()).toEqual([]);
  });

  it("lists a task's runs, newest first, and opens one", async () => {
    const older = makeRun();
    const newer = makeRun({ status: 'done' });
    const t = setup([[older, newer]]);
    const shown = t.links.show({ taskId: TASK });
    expect(t.links.element.textContent).toBe('Loading…');
    expect(t.api.call).toHaveBeenCalledWith('runs.list', { taskId: TASK });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual([newer.title, older.title]);
    expect(t.links.element.querySelector('.run-badge')?.textContent).toBe(
      'Done',
    );
    t.links.element.querySelector<HTMLElement>('.run-link')!.click();
    expect(t.openRun).toHaveBeenCalledWith(newer.id);
  });

  it('adds runs the host reports for the same task only', async () => {
    const t = setup([[]]);
    const shown = t.links.show({ taskId: TASK });
    t.answer(0);
    await shown;
    expect(t.links.element.textContent).toBe('No runs yet.');
    t.changed(makeRun({ taskId: OTHER_TASK, title: 'Elsewhere' }));
    const mine = makeRun({ title: 'Mine' });
    t.changed(mine);
    expect(t.titles()).toEqual(['Mine']);
    // A finished run updates in place.
    t.changed({
      ...mine,
      status: 'done',
      updatedAt: '2026-12-09T12:00:00.000Z',
    });
    expect(t.links.element.querySelector('.run-badge')?.textContent).toBe(
      'Done',
    );
  });

  it('keeps a change that lands before an older list', async () => {
    const run = makeRun();
    const t = setup([[run]]);
    const shown = t.links.show({ taskId: TASK });
    t.changed({
      ...run,
      status: 'done',
      updatedAt: '2026-12-09T12:00:00.000Z',
    });
    t.answer(0);
    await shown;
    expect(t.links.element.querySelector('.run-badge')?.textContent).toBe(
      'Done',
    );
  });

  it("drops a list that comes back after another task's was asked for", async () => {
    const t = setup([[makeRun({ title: 'First task' })], []]);
    const first = t.links.show({ taskId: TASK });
    const second = t.links.show({ taskId: OTHER_TASK });
    t.answer(1);
    await second;
    t.answer(0);
    await first;
    expect(t.titles()).toEqual([]);
    expect(t.links.element.textContent).toBe('No runs yet.');
  });

  it("shows a project's latest runs up to the limit", async () => {
    const runs = [1, 2, 3].map(() => makeRun({ taskId: null }));
    const t = setup([runs], 2);
    const shown = t.links.show({ projectId: PROJECT });
    expect(t.api.call).toHaveBeenCalledWith('runs.list', {
      projectId: PROJECT,
    });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual([runs[2]!.title, runs[1]!.title]);
  });

  it('keeps the keyboard on a run through a redraw', async () => {
    const run = makeRun();
    const t = setup([[run]]);
    const shown = t.links.show({ taskId: TASK });
    t.answer(0);
    await shown;
    t.links.element.querySelector<HTMLElement>('.run-link')!.focus();
    t.changed({
      ...run,
      status: 'done',
      updatedAt: '2026-12-09T12:00:00.000Z',
    });
    expect(
      (document.activeElement as HTMLElement | null)?.dataset['runId'],
    ).toBe(run.id);
  });

  it('asks once while a list is on its way, however often it is shown', async () => {
    const t = setup([[makeRun({ title: 'Once' })]]);
    const first = t.links.show({ projectId: PROJECT });
    const again = t.links.show({ projectId: PROJECT });
    expect(t.api.call).toHaveBeenCalledTimes(1);
    t.answer(0);
    await Promise.all([first, again]);
    expect(t.titles()).toEqual(['Once']);
  });

  it('stops when hidden: late lists and events are dropped', async () => {
    const t = setup([[makeRun()]]);
    const shown = t.links.show({ taskId: TASK });
    await t.links.show(undefined);
    t.answer(0);
    await shown;
    t.changed(makeRun());
    await flush();
    expect(t.links.element.children).toHaveLength(0);
  });

  it('lists the run whose plan made the task, saying so, and follows it', async () => {
    const planner = makeRun({ title: 'Planner', taskId: null, status: 'done' });
    const started = makeRun({ title: 'Started' });
    const t = setup([[started, planner]]);
    const shown = t.links.show({ taskId: TASK, madeFrom: planner.id });
    // The host finds the run that made it by the task alone.
    expect(t.api.call).toHaveBeenCalledWith('runs.list', { taskId: TASK });
    t.answer(0);
    await shown;
    expect(t.titles()).toEqual(['Started', 'Planner']);
    expect(
      t.links.element.querySelector(
        `[data-run-id="${planner.id}"] .run-link-note`,
      )?.textContent,
    ).toBe('Its plan made this task');
    expect(t.links.element.querySelectorAll('.run-link-note')).toHaveLength(1);
    t.changed({ ...planner, title: 'Planner, renamed', updatedAt: at() });
    expect(t.titles()).toContain('Planner, renamed');
  });
});
