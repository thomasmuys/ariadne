import {
  timeEntryProblem,
  type HostEvent,
  type TimeEntry,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createEntryForm } from './entry-form.ts';
import { createEntryList } from './entry-rows.ts';
import { latestAnswer } from '../latest-answer.ts';

type TimeApi = Pick<AriadneBridge, 'call' | 'onHostEvent'>;

export interface TaskTimeOptions {
  api: TimeApi;
  onError(error: unknown): void;
  /** Says something to screen readers. */
  announce(text: string): void;
  now?: () => Date;
}

export interface TaskTime {
  readonly element: HTMLElement;
  /**
   * Loads and shows a task's time entries; `key` names it to screen readers.
   * Undefined clears them and drops answers still on their way.
   */
  show(taskId: string | undefined, key?: string): Promise<void>;
  /** Loads the entries again, after a reconnect. */
  refresh(): Promise<void>;
}

/** Times from the entry form, before they are checked. */
interface FormTimes {
  startedAt: string;
  endedAt: string | null;
}

/**
 * Adds an entry to a task, or changes entry `editing`. Resolves with why it
 * could not, in words for the form, or undefined once the host stored it.
 */
async function saveEntry({
  api,
  taskId,
  editing,
  times,
  now,
}: {
  api: TimeApi;
  taskId: string;
  editing: string | undefined;
  times: FormTimes;
  now: Date;
}): Promise<string | undefined> {
  const problem = timeEntryProblem(times, now);
  if (problem) return problem;
  const { startedAt, endedAt } = times;
  try {
    if (editing)
      await api.call('timeEntries.update', {
        id: editing,
        startedAt,
        ...(endedAt ? { endedAt } : {}),
      });
    else if (endedAt)
      await api.call('timeEntries.add', { taskId, startedAt, endedAt });
    else return 'Give the entry an end.';
  } catch (error) {
    return error instanceof Error ? error.message : 'Could not save the entry.';
  }
  return undefined;
}

/** The section's heading row: its name, the total, the timer and Add time. */
function sectionHead() {
  const head = document.createElement('div');
  head.className = 'task-time-head';
  const heading = document.createElement('h2');
  heading.id = 'task-time-label';
  heading.textContent = 'Time';
  const total = document.createElement('span');
  total.className = 'task-time-total';
  const timer = document.createElement('button');
  timer.type = 'button';
  timer.className = 'small';
  timer.dataset.focusKey = 'detail:timer';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'quiet small';
  add.textContent = 'Add time';
  add.dataset.focusKey = 'detail:add-time';
  head.append(heading, total, timer, add);
  return { head, heading, total, timer, add };
}

/**
 * A task's time: its total, a timer to start and stop, and its entries, which
 * can be added, edited and deleted by hand. Only one timer runs at a time;
 * the host stops the one on another task when this one starts.
 */
export function createTaskTime({
  api,
  onError,
  announce,
  now = () => new Date(),
}: TaskTimeOptions): TaskTime {
  const element = document.createElement('section');
  element.className = 'task-time';
  element.hidden = true;
  const { head, heading, total, timer, add } = sectionHead();
  const form = createEntryForm({
    now,
    save: async (editing, times) => {
      if (!taskId) return undefined;
      const key = taskKey;
      loads.drop();
      const why = await saveEntry({ api, taskId, editing, times, now: now() });
      if (why) void load();
      else announce(editing ? 'Saved the entry.' : `Added time to ${key}.`);
      return why;
    },
  });
  const list = createEntryList({
    labelledBy: heading.id,
    total,
    fallbackFocus: add,
    now,
    edit: (entry) => form.open(entry),
    delete: (entry) => {
      if (form.editing === entry.id) form.close();
      write(
        api.call('timeEntries.delete', { id: entry.id }),
        'Deleted the entry.',
      );
    },
  });
  element.append(head, list.empty, list.element, form.element);

  let taskId: string | undefined;
  let taskKey = 'this task';
  let entries: TimeEntry[] = [];
  /** Every change of task and every write drops the loads on their way. */
  const loads = latestAnswer();

  const running = () => entries.find((entry) => entry.endedAt === null);

  function draw(): void {
    list.show(entries);
    timer.textContent = running() ? 'Stop timer' : 'Start timer';
    timer.setAttribute('aria-label', `${timer.textContent} on ${taskKey}`);
  }

  async function load(): Promise<void> {
    const id = taskId;
    const mine = loads.ask();
    if (!id) return;
    let listed: TimeEntry[];
    try {
      listed = await api.call('timeEntries.list', { taskId: id });
    } catch {
      // The host went away or the task is gone: keep what is shown;
      // reconnecting or reopening loads again.
      return;
    }
    if (mine.stale() || taskId !== id) return;
    entries = listed;
    draw();
  }

  /** Sends a change; the host's event then loads the list again. */
  function write(call: Promise<unknown>, done: string): void {
    loads.drop();
    call.then(
      () => announce(done),
      (error: unknown) => {
        onError(error);
        void load();
      },
    );
  }

  timer.addEventListener('click', () => {
    const on = running();
    if (on)
      write(
        api.call('timeEntries.stop', { id: on.id }),
        `Stopped the timer on ${taskKey}.`,
      );
    else if (taskId)
      write(
        api.call('timeEntries.start', { taskId }),
        `Started the timer on ${taskKey}.`,
      );
  });
  add.addEventListener('click', () => form.open(undefined));

  api.onHostEvent((event: HostEvent) => {
    // A timer started on another task names this one too, as it stops.
    if (
      taskId &&
      event.event === 'timeEntries.changed' &&
      event.data.taskIds.includes(taskId)
    )
      void load();
  });

  return {
    element,
    async show(next, key) {
      taskId = next;
      taskKey = key ?? 'this task';
      entries = [];
      form.close();
      element.hidden = next === undefined;
      list.clear();
      draw();
      await load();
    },
    refresh: load,
  };
}
