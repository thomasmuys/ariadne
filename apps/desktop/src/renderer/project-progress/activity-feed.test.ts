// @vitest-environment happy-dom
import type {
  HostEvent,
  ProjectActivityEntry,
  RpcParams,
  RpcResult,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createActivityFeed,
  FEED_PAGE,
  FEED_SETTLE_MS,
  touchesFeed,
} from './activity-feed.ts';

const P1 = '00000000-0000-4000-a000-000000000001';
const P2 = '00000000-0000-4000-a000-000000000002';
const PAGE = '00000000-0000-4000-a000-000000000010';
const TASK = '00000000-0000-4000-a000-000000000011';
const RUN = '00000000-0000-4000-a000-000000000012';
const NOW = new Date('2026-12-10T12:00:00.000Z');

const pageEntry = (at: string, id = `page:${at}`): ProjectActivityEntry => ({
  id,
  at,
  actor: { kind: 'user' },
  item: { kind: 'page', pageId: PAGE, title: 'Design', versions: 2 },
});
const taskEntry: ProjectActivityEntry = {
  id: 'task:1',
  at: '2026-12-10T11:00:00.000Z',
  actor: { kind: 'assistant' },
  item: { kind: 'task', taskId: TASK, key: 'T-4', title: 'Fix the jump' },
};
const runEntry: ProjectActivityEntry = {
  id: `run:${RUN}`,
  at: '2026-12-10T11:30:00.000Z',
  actor: { kind: 'agent', name: 'Codex', runId: RUN },
  item: { kind: 'run', runId: RUN, title: 'Add tests', status: 'failed' },
};

type Answer = RpcResult<'projects.activity'>;

let listeners: ((event: HostEvent) => void)[];
let asked: RpcParams<'projects.activity'>[];
let answers: ((asked: RpcParams<'projects.activity'>) => Promise<Answer>)[];

function setup() {
  document.body.innerHTML = '';
  const api = {
    call: vi.fn(async (_method: string, params: unknown) => {
      const query = params as RpcParams<'projects.activity'>;
      asked.push(query);
      const next = answers.shift();
      if (!next) throw new Error('No answer');
      return next(query);
    }),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => {};
    },
  };
  const openPage = vi.fn();
  const openTask = vi.fn();
  const openRun = vi.fn();
  const feed = createActivityFeed({
    api: api as never,
    openPage,
    openTask,
    openRun,
    now: () => NOW,
  });
  document.body.append(feed.element);
  const rows = () =>
    [...feed.element.querySelectorAll('.home-activity-text')].map(
      (row) => row.textContent,
    );
  const hint = () => feed.element.querySelector<HTMLElement>('.hint')!;
  const older = () =>
    feed.element.querySelector<HTMLButtonElement>('.home-activity-older')!;
  const emit = (event: HostEvent) => {
    for (const listener of listeners) listener(event);
  };
  return { feed, openPage, openTask, openRun, rows, hint, older, emit };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  listeners = [];
  asked = [];
  answers = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('activity feed', () => {
  it('shows the last week’s entries with who did what, each opening its item', async () => {
    const { feed, rows, openPage, openTask, openRun, hint, older } = setup();
    answers.push(async () => ({
      entries: [runEntry, taskEntry, pageEntry('2026-12-09T08:00:00.000Z')],
      more: false,
    }));
    feed.show(P1);
    expect(hint().textContent).toBe('Loading…');
    await settle();
    expect(asked[0]).toMatchObject({
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      projectId: P1,
      since: '2026-12-03T12:00:00.000Z',
      limit: FEED_PAGE,
    });
    expect(rows()).toEqual([
      'Codex failed on Add tests',
      'The assistant finished T-4 Fix the jump',
      'You changed Design',
    ]);
    expect(hint().hidden).toBe(true);
    expect(older().hidden).toBe(true);
    const buttons = feed.element.querySelectorAll<HTMLButtonElement>(
      '.home-activity-list button',
    );
    buttons[0]!.click();
    buttons[1]!.click();
    buttons[2]!.click();
    expect(openRun).toHaveBeenCalledWith(RUN);
    expect(openTask).toHaveBeenCalledWith(TASK);
    expect(openPage).toHaveBeenCalledWith(PAGE);
  });

  it('says when the week was quiet, and pages in older entries', async () => {
    const { feed, rows, hint, older } = setup();
    answers.push(async () => ({ entries: [], more: true }));
    feed.show(P1);
    await settle();
    expect(hint().textContent).toBe('Nothing happened in the last 7 days.');
    expect(older().hidden).toBe(false);

    const first = pageEntry('2026-11-20T08:00:00.000Z');
    answers.push(async () => ({ entries: [first], more: true }));
    older().click();
    expect(older().textContent).toBe('Loading…');
    await settle();
    expect(asked[1]).toMatchObject({ projectId: P1, limit: 20 });
    expect(asked[1]?.before).toBeUndefined();
    expect(rows()).toEqual(['You changed Design']);

    const last = pageEntry('2026-11-01T08:00:00.000Z');
    answers.push(async () => ({ entries: [last], more: false }));
    older().focus();
    older().click();
    await settle();
    expect(asked[2]?.timeZone).toBe(asked[0]?.timeZone);
    expect(asked[2]?.before).toEqual(first);
    expect(rows()).toHaveLength(2);
    expect(older().hidden).toBe(true);
    // The keyboard lands on the first entry it brought.
    expect(document.activeElement?.getAttribute('data-focus-key')).toBe(
      `activity:${last.id}`,
    );
  });

  it('says when older entries could not load, and keeps what it has', async () => {
    const { feed, rows, hint, older } = setup();
    answers.push(async () => ({ entries: [taskEntry], more: true }));
    feed.show(P1);
    await settle();
    older().focus();
    older().click();
    await settle();
    expect(rows()).toHaveLength(1);
    expect(hint().hidden).toBe(false);
    expect(hint().textContent).toBe(
      'Couldn’t load older entries. Try Show older again.',
    );
    expect(document.activeElement).toBe(older());
  });

  it('loads again when something happens in the project, keeping older entries', async () => {
    const { feed, rows, emit } = setup();
    answers.push(async () => ({ entries: [taskEntry], more: false }));
    feed.show(P1);
    await settle();

    emit({
      type: 'event',
      event: 'projects.activity',
      data: { projectId: P2 },
    });
    await vi.advanceTimersByTimeAsync(FEED_SETTLE_MS);
    expect(asked).toHaveLength(1);

    answers.push(async () => ({ entries: [runEntry, taskEntry], more: false }));
    emit({
      type: 'event',
      event: 'projects.activity',
      data: { projectId: P1 },
    });
    emit({
      type: 'event',
      event: 'projects.activity',
      data: { projectId: P1 },
    });
    await vi.advanceTimersByTimeAsync(FEED_SETTLE_MS);
    expect(asked).toHaveLength(2);
    expect(rows()).toHaveLength(2);
  });

  it('keeps focus on the entry it was on when the feed loads again', async () => {
    const { feed, emit } = setup();
    answers.push(async () => ({ entries: [taskEntry], more: false }));
    feed.show(P1);
    await settle();
    feed.element.querySelector<HTMLButtonElement>('.home-item')!.focus();
    answers.push(async () => ({ entries: [runEntry, taskEntry], more: false }));
    emit({
      type: 'event',
      event: 'projects.activity',
      data: { projectId: P1 },
    });
    await vi.advanceTimersByTimeAsync(FEED_SETTLE_MS);
    expect(document.activeElement?.textContent).toContain('Fix the jump');
  });

  it('drops an answer for a project no longer shown', async () => {
    const { feed, rows } = setup();
    let release!: (answer: Answer) => void;
    answers.push(() => new Promise((resolve) => (release = resolve)));
    feed.show(P1);
    answers.push(async () => ({ entries: [], more: false }));
    feed.show(P2);
    await settle();
    release({ entries: [taskEntry], more: false });
    await settle();
    expect(rows()).toEqual([]);
  });

  it('says when it cannot load, and tries again on request', async () => {
    const { feed, hint, rows } = setup();
    feed.show(P1);
    await settle();
    expect(hint().textContent).toContain('Couldn’t load the activity');
    answers.push(async () => ({ entries: [taskEntry], more: false }));
    feed.element
      .querySelector<HTMLButtonElement>('[data-focus-key="activity-retry"]')!
      .click();
    await settle();
    expect(rows()).toHaveLength(1);
  });
});

describe('touchesFeed', () => {
  it('hears page versions and runs of the project, and any task change', () => {
    const run = (projectId: string | null, endedAt: string | null) =>
      ({
        type: 'event',
        event: 'runs.changed',
        data: { run: { projectId, endedAt } },
      }) as unknown as HostEvent;
    expect(touchesFeed(run(P1, NOW.toISOString()), P1)).toBe(true);
    expect(touchesFeed(run(P1, null), P1)).toBe(false);
    expect(touchesFeed(run(P2, NOW.toISOString()), P1)).toBe(false);
    expect(
      touchesFeed({ type: 'event', event: 'projects.changed', data: {} }, P1),
    ).toBe(false);
    const tasks = (changed: object[], removed: string[] = []) =>
      ({
        type: 'event',
        event: 'tasks.changed',
        data: { version: 1, trash: false, rows: { changed, removed } },
      }) as unknown as HostEvent;
    expect(touchesFeed(tasks([{ projectId: P1, status: 'done' }]), P1)).toBe(
      true,
    );
    expect(touchesFeed(tasks([{ projectId: P1, status: 'todo' }]), P1)).toBe(
      false,
    );
    expect(touchesFeed(tasks([{ projectId: P2, status: 'done' }]), P1)).toBe(
      false,
    );
    expect(touchesFeed(tasks([], [TASK]), P1)).toBe(true);
  });
});
