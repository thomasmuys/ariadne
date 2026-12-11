// @vitest-environment happy-dom
import type {
  HostEvent,
  TaskActivityEntry,
  TaskActor,
} from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { activityTime, entryText } from './activity-text.ts';
import { touches, withLatest } from './entries.ts';
import { createTaskActivity } from './task-activity.ts';

const TASK = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const RUN = '00000000-0000-4000-8000-0000000000f1';
const NOW = new Date(2026, 11, 10, 15, 0);
const YOU: TaskActor = { kind: 'user' };

let ids = 0;
function entry(fields: Partial<TaskActivityEntry> = {}): TaskActivityEntry {
  ids += 1;
  return {
    id: ids,
    taskId: TASK,
    at: new Date(2026, 11, 10, 14, 0).toISOString(),
    actor: YOU,
    kind: 'changed',
    changes: [{ field: 'priority', from: 'none', to: 'high' }],
    repeatOf: null,
    ...fields,
  };
}

describe('entryText', () => {
  it('says a short change in one sentence', () => {
    expect(
      entryText(
        entry({
          changes: [
            { field: 'status', from: 'todo', to: 'doing' },
            { field: 'dueDate', from: null, to: '2026-12-24' },
          ],
        }),
        NOW,
      ),
    ).toMatchObject({
      actor: 'You',
      runId: null,
      summary: expect.stringMatching(
        /^moved it from To do to Doing and set the due date to (24 Dec|Dec 24)$/,
      ),
      details: [],
    });
  });

  it('lists the changes of a bigger one, and names an agent’s run', () => {
    const text = entryText(
      entry({
        kind: 'created',
        actor: { kind: 'agent', name: 'Claude Code', runId: RUN },
        changes: [
          { field: 'priority', from: 'none', to: 'urgent' },
          {
            field: 'labels',
            added: [{ id: 'l1', name: 'Bug' }],
            removed: [],
          },
        ],
      }),
      NOW,
    );
    expect(text).toEqual({
      actor: 'Claude Code',
      runId: RUN,
      summary: 'created the task',
      details: ['set the priority to Urgent', 'added the label Bug'],
    });
  });

  it('counts the changes when there is no headline', () => {
    const changes = [
      { field: 'kind', from: 'task', to: 'epic' },
      { field: 'priority', from: 'none', to: 'low' },
      { field: 'title', from: 'A', to: 'B' },
    ] as const;
    expect(
      entryText(
        entry({ changes: [...changes], actor: { kind: 'assistant' } }),
        NOW,
      ).summary,
    ).toBe('made 3 changes');
  });
});

describe('activityTime', () => {
  it('reads like a feed: just now, minutes, today, yesterday, then the date', () => {
    const at = (minutesAgo: number) =>
      new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
    expect(activityTime(at(0), NOW)).toBe('Just now');
    expect(activityTime(at(5), NOW)).toBe('5 min ago');
    expect(activityTime(at(120), NOW)).toMatch(/^(13.00|01.00 PM)$/);
    expect(activityTime(at(24 * 60), NOW)).toMatch(
      /^Yesterday (15.00|03.00 PM)$/,
    );
    expect(activityTime(at(5 * 24 * 60), NOW)).toMatch(/5 Dec|Dec 5/);
  });
});

describe('withLatest', () => {
  it('keeps the older entries loaded below the latest page', () => {
    const [a, b, c, d] = [entry(), entry(), entry(), entry()];
    const shown = { entries: [c, b, a], more: false };
    const joined = { ...c, changes: [] };
    expect(withLatest(shown, { entries: [d, joined], more: true })).toEqual({
      entries: [d, joined, b, a],
      more: false,
    });
    // All of it fits the page: the page is all there is.
    expect(withLatest(shown, { entries: [d, c], more: false })).toEqual({
      entries: [d, c],
      more: false,
    });
  });
});

describe('touches', () => {
  const task = (id: string, blockedBy: string[] = []) =>
    ({ id, blockedBy }) as never;
  const rows = (changed: never[], removed: string[] = []) => ({
    rows: { changed, removed },
    trash: false,
  });

  it('reloads for the task itself, and learns what blocks it', () => {
    const result = touches(rows([task(TASK, [OTHER])]), TASK, new Set());
    expect(result.reload).toBe(true);
    expect([...result.linked]).toEqual([OTHER]);
  });

  it('reloads for a task linked either way, or one that let go', () => {
    expect(touches(rows([task(OTHER, [TASK])]), TASK, new Set()).reload).toBe(
      true,
    );
    expect(touches(rows([task(OTHER)]), TASK, new Set([OTHER])).reload).toBe(
      true,
    );
    expect(touches(rows([], [OTHER]), TASK, new Set([OTHER])).reload).toBe(
      true,
    );
  });

  it('leaves unrelated changes alone, but not the trash or a full reload', () => {
    expect(touches(rows([task(OTHER)]), TASK, new Set()).reload).toBe(false);
    expect(
      touches({ ...rows([task(OTHER)]), trash: true }, TASK, new Set()).reload,
    ).toBe(true);
    expect(touches({ trash: false }, TASK, new Set()).reload).toBe(true);
  });
});

/** A host that serves `log` newest first, 2 at a time, and tells listeners. */
function fakeHost(log: TaskActivityEntry[]) {
  const listeners = new Set<(event: HostEvent) => void>();
  let failing = false;
  const api = {
    call: vi.fn(
      (
        _method: string,
        { taskId, before }: { taskId: string; before?: number },
      ) => {
        if (failing) return Promise.reject(new Error('Host gone'));
        const older = log
          .filter(
            (e) =>
              e.taskId === taskId && (before === undefined || e.id < before),
          )
          .sort((a, b) => b.id - a.id);
        return Promise.resolve({
          entries: older.slice(0, 2),
          more: older.length > 2,
        });
      },
    ),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const changed = () => {
    for (const listener of listeners)
      listener({
        type: 'event',
        event: 'tasks.changed',
        data: { version: 1, trash: false },
      });
  };
  return {
    api,
    changed,
    fail: (on: boolean) => {
      failing = on;
    },
  };
}

function setup(log: TaskActivityEntry[]) {
  const host = fakeHost(log);
  const opened: string[] = [];
  const activity = createTaskActivity({
    api: host.api as never,
    openRun: (id) => opened.push(id),
    now: () => NOW,
  });
  document.body.replaceChildren(activity.element);
  const lines = () =>
    [...activity.element.querySelectorAll('.task-activity-line')].map((line) =>
      [...line.childNodes]
        .filter((node) => node.nodeName !== 'TIME')
        .map((node) => node.textContent)
        .join('')
        .trim(),
    );
  const button = (name: string) =>
    [...activity.element.querySelectorAll('button')].find(
      (b) => b.textContent === name && !b.hidden,
    );
  const status = () =>
    activity.element.querySelector('.task-activity-status')?.textContent;
  const flush = async () => {
    for (let i = 0; i < 3; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { activity, host, opened, lines, button, status, flush };
}

describe('createTaskActivity', () => {
  it('shows the latest entries, newest first, and older ones on request', async () => {
    const log = [
      entry({ kind: 'created', changes: [] }),
      entry({ changes: [{ field: 'title', from: 'A', to: 'B' }] }),
      entry({ changes: [{ field: 'status', from: 'todo', to: 'doing' }] }),
    ];
    const { activity, lines, button } = setup(log);
    await activity.show(TASK, 'T-1');
    expect(lines()).toEqual([
      'You moved it from To do to Doing',
      'You renamed it from “A” to “B”',
    ]);
    expect(
      activity.element.querySelector('ol')?.getAttribute('aria-label'),
    ).toBe('Activity of T-1');
    button('Show older activity')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(lines()).toHaveLength(3);
    expect(lines()[2]).toBe('You created the task');
    expect(button('Show older activity')).toBeUndefined();
  });

  it('links an agent run’s name to the run', async () => {
    const { activity, opened, button } = setup([
      entry({ actor: { kind: 'agent', name: 'Codex', runId: RUN } }),
    ]);
    await activity.show(TASK, 'T-1');
    button('Codex')?.click();
    expect(opened).toEqual([RUN]);
  });

  it('follows changes from elsewhere, keeping focus on Show older', async () => {
    const log = [entry(), entry(), entry()];
    const { activity, host, lines, button, flush } = setup(log);
    await activity.show(TASK, 'T-1');
    button('Show older activity')?.focus();
    log.push(
      entry({
        actor: { kind: 'assistant' },
        changes: [{ field: 'kind', from: 'task', to: 'epic' }],
      }),
    );
    host.changed();
    await flush();
    expect(lines()[0]).toBe('The assistant made it an epic');
    expect(document.activeElement?.textContent).toBe('Show older activity');
  });

  it('moves focus to the list when Show older goes away', async () => {
    const { activity, button, flush } = setup([entry(), entry(), entry()]);
    await activity.show(TASK, 'T-1');
    const older = button('Show older activity');
    older?.focus();
    older?.click();
    await flush();
    expect(button('Show older activity')).toBeUndefined();
    expect(document.activeElement).toBe(activity.element.querySelector('ol'));
  });

  it('says when there is nothing yet, and when it could not load', async () => {
    const { activity, host, status, button, lines } = setup([]);
    await activity.show(TASK, 'T-1');
    expect(status()).toMatch(/^Nothing has happened/);
    host.fail(true);
    await activity.refresh();
    expect(status()).toBe('Could not load the activity.');
    host.fail(false);
    button('Try again')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(status()).toMatch(/^Nothing has happened/);
    expect(lines()).toEqual([]);
  });

  it('drops an answer for a task that is no longer open', async () => {
    const log = [entry(), entry({ taskId: OTHER })];
    const { activity, lines } = setup(log);
    const first = activity.show(TASK, 'T-1');
    await activity.show(OTHER, 'T-2');
    await first;
    expect(lines()).toHaveLength(1);
    expect(
      activity.element.querySelector('ol')?.getAttribute('aria-label'),
    ).toBe('Activity of T-2');
    await activity.show(undefined);
    expect(activity.element.hidden).toBe(true);
  });
});
