import type { HostEvent, TaskActivityEntry } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import { activityTime, entryText } from './activity-text.ts';
import { touches, withLatest } from './entries.ts';

export interface TaskActivityOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens the run an agent's change came from. */
  openRun(id: string): void;
  /** The tasks linked to task `id` by blocking links, as the view knows them. */
  related?: (id: string) => string[];
  now?: () => Date;
}

export interface TaskActivity {
  readonly element: HTMLElement;
  /**
   * Shows task `taskId`'s activity, named `key` to screen readers, and
   * keeps it current. Undefined clears it and drops answers on their way.
   */
  show(taskId: string | undefined, key?: string): Promise<void>;
  /** Loads the latest entries again, after a reconnect. */
  refresh(): Promise<void>;
}

/** One entry: who, what, when, and the changes as a list when there are many. */
function entryItem(
  entry: TaskActivityEntry,
  { openRun, now }: { openRun(id: string): void; now: Date },
): HTMLLIElement {
  const text = entryText(entry, now);
  const item = el('li', { className: 'task-activity-entry' });
  item.dataset.kind = entry.kind;
  const line = el('p', { className: 'task-activity-line' });
  const actor = text.runId
    ? button(text.actor, () => openRun(text.runId ?? ''), {
        className: 'task-activity-actor link-button',
        title: 'Open the run',
      })
    : el('strong', {
        className: 'task-activity-actor',
        textContent: text.actor,
      });
  if (text.runId) actor.dataset.focusKey = `activity:run:${entry.id}`;
  const at = new Date(entry.at);
  const time = el('time', {
    className: 'task-activity-time',
    dateTime: entry.at,
    textContent: activityTime(entry.at, now),
    title: at.toLocaleString(),
  });
  line.append(actor, ` ${text.summary}`, time);
  item.append(line);
  if (text.details.length > 0)
    item.append(
      el(
        'ul',
        { className: 'task-activity-details' },
        ...text.details.map((detail) => el('li', { textContent: detail })),
      ),
    );
  return item;
}

/** The section's elements, empty and hidden until a task shows. */
function sectionParts(press: { retry(): void; older(): void }) {
  const element = el('section', { className: 'task-activity' });
  element.hidden = true;
  const heading = el('h2', { textContent: 'Activity' });
  const list = el('ol', { className: 'task-activity-list', tabIndex: -1 });
  const status = el('p', { className: 'hint task-activity-status' });
  status.setAttribute('role', 'status');
  const retry = button('Try again', press.retry, { className: 'quiet small' });
  retry.dataset.focusKey = 'activity:retry';
  retry.hidden = true;
  const older = button('Show older activity', press.older, {
    className: 'quiet small task-activity-older',
  });
  older.dataset.focusKey = 'activity:older';
  older.hidden = true;
  element.append(heading, list, status, retry, older);
  return { element, list, status, retry, older };
}

type Parts = ReturnType<typeof sectionParts>;

/** What the section shows. */
interface ActivityState {
  entries: readonly TaskActivityEntry[];
  /** Whether older entries remain to load. */
  more: boolean;
  /** The latest entries could not be loaded. */
  failed: boolean;
  /** Older entries could not be loaded; Show older tries again. */
  olderFailed: boolean;
  loaded: boolean;
  loadingOlder: boolean;
  openRun(id: string): void;
  now: Date;
}

/** Draws the entries and the line under them, keeping focus where it was. */
function drawActivity(
  { element, list, status, retry, older }: Parts,
  state: ActivityState,
): void {
  // A redraw must not drop focus from a run link, Show older or Try again.
  const active = document.activeElement as HTMLElement | null;
  const focused = active?.dataset.focusKey;
  const { entries, failed } = state;
  list.replaceChildren(...entries.map((entry) => entryItem(entry, state)));
  list.hidden = entries.length === 0;
  retry.hidden = !failed;
  older.hidden = !state.more || failed;
  older.textContent = state.loadingOlder
    ? 'Loading older activity…'
    : 'Show older activity';
  status.textContent = statusText({ ...state, empty: entries.length === 0 });
  status.hidden = status.textContent === '';
  const again =
    focused &&
    element.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(focused)}"]`,
    );
  if (again && !again.hidden) again.focus();
  // Show older or Try again went once its work was done: the list takes over.
  else if (active && element.contains(active) && active.hidden) list.focus();
}

/** What the line under the list says, if anything. */
function statusText(state: {
  failed: boolean;
  olderFailed: boolean;
  loaded: boolean;
  empty: boolean;
}): string {
  if (state.failed) return 'Could not load the activity.';
  if (state.olderFailed) return 'Could not load older activity.';
  if (state.loaded && state.empty)
    return 'Nothing has happened to this task since Ariadne began keeping its activity.';
  return '';
}

/**
 * A task's activity, newest first: what changed, who changed it (the user,
 * the assistant or an agent run, which links to the run) and when. Loads
 * the latest entries, then older ones as the list scrolls into view or on
 * Show older, and follows the task's changes from every window and agent.
 */
export function createTaskActivity({
  api,
  openRun,
  related = () => [],
  now = () => new Date(),
}: TaskActivityOptions): TaskActivity {
  const parts = sectionParts({
    retry: () => void load('latest'),
    older: () => void load('older'),
  });
  const { element, list, older } = parts;

  let taskId: string | undefined;
  let entries: TaskActivityEntry[] = [];
  let more = false;
  let failed = false;
  let olderFailed = false;
  let loaded = false;
  /** Loads of the latest entries; a change of task drops them. */
  const latest = latestAnswer();
  /** Loads of older entries; a change of task drops them. */
  const olderLoads = latestAnswer();
  let loadingOlder = false;

  // Loads older entries as Show older scrolls into view.
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((seen) => {
          if (seen.some((entry) => entry.isIntersecting)) void load('older');
        });
  observer?.observe(older);

  const draw = () =>
    drawActivity(parts, {
      entries,
      more,
      failed,
      olderFailed,
      loaded,
      loadingOlder,
      openRun,
      now: now(),
    });

  async function load(which: 'latest' | 'older'): Promise<void> {
    const id = taskId;
    if (!id) return;
    if (which === 'older') {
      const last = entries.at(-1);
      if (!more || !last || loadingOlder) return;
      const asked = olderLoads.ask();
      loadingOlder = true;
      older.setAttribute('aria-busy', 'true');
      draw();
      try {
        const page = await api.call('tasks.activity', {
          taskId: id,
          before: last.id,
        });
        if (asked.stale()) return;
        entries = [...entries, ...page.entries];
        more = page.more;
        olderFailed = false;
      } catch (error) {
        if (asked.stale()) return;
        olderFailed = true;
        console.warn(
          '[activity] could not load older entries',
          errorText(error),
        );
      } finally {
        if (!asked.stale()) {
          loadingOlder = false;
          older.removeAttribute('aria-busy');
          draw();
        }
      }
      return;
    }
    const asked = latest.ask();
    try {
      const page = await api.call('tasks.activity', { taskId: id });
      if (asked.stale()) return;
      // Older entries already shown stay; the latest ones replace theirs.
      const merged = withLatest({ entries, more }, page);
      entries = merged.entries;
      more = merged.more;
      failed = false;
      loaded = true;
    } catch (error) {
      if (asked.stale()) return;
      failed = true;
      console.warn('[activity] could not load', errorText(error));
    }
    draw();
  }

  /** Tasks linked to the open one, whose changes may change its activity. */
  let linked = new Set<string>();
  api.onHostEvent((event: HostEvent) => {
    if (event.event !== 'tasks.changed' || !taskId) return;
    const touched = touches(event.data, taskId, linked);
    linked = touched.linked;
    if (touched.reload) void load('latest');
  });

  return {
    element,
    async show(id, key) {
      if (id === taskId) return load('latest');
      linked = new Set(id ? related(id) : []);
      latest.drop();
      olderLoads.drop();
      taskId = id;
      entries = [];
      more = false;
      failed = false;
      olderFailed = false;
      loaded = false;
      loadingOlder = false;
      older.removeAttribute('aria-busy');
      element.hidden = id === undefined;
      list.setAttribute('aria-label', key ? `Activity of ${key}` : 'Activity');
      draw();
      if (id) await load('latest');
    },
    refresh: () => load('latest'),
  };
}
