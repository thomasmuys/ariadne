import type { HostEvent, TaskActivityEntry } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { ShowNotice } from '../notice.ts';
import { createPicker } from '../picker/picker.ts';
import type { MountEditor } from '../tasks/task-descriptions.ts';
import { entryText } from './activity-text.ts';
import { activityLine } from './activity-line.ts';
import { createTaskComments, type TaskComments } from './comments.ts';
import { touches, withEntry, withLatest } from './entries.ts';

export interface TaskActivityOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Shows a comment, or the box to write one, in an editor. */
  mountEditor: MountEditor;
  /** Opens the run an agent's change came from. */
  openRun(id: string): void;
  /** Says a comment was deleted, with its Undo. */
  notify?: ShowNotice | undefined;
  onError(error: unknown): void;
  /** Keeps unsent comments; `localStorage` by default. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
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
  /** Puts the cursor in the box to comment on the task. */
  startComment(): void;
}

/** One entry: who, what, when, and the changes as a list when there are many. */
function entryItem(
  entry: TaskActivityEntry,
  context: { openRun(id: string): void; now: Date },
): HTMLLIElement {
  const text = entryText(entry, context.now);
  const item = el('li', { className: 'task-activity-entry' });
  item.dataset.kind = entry.kind;
  item.append(activityLine(entry, text, context));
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

/**
 * Puts `items` in `list` in order, moving none that are already in place,
 * so a comment being edited keeps its focus and selection as others come.
 */
function placeItems(list: HTMLElement, items: readonly HTMLElement[]): void {
  const keep = new Set<Element>(items);
  for (const child of [...list.children]) if (!keep.has(child)) child.remove();
  items.forEach((item, at) => {
    const there = list.children[at];
    if (there !== item) list.insertBefore(item, there ?? null);
  });
}

/** The section's elements, empty and hidden until a task shows. */
function sectionParts(
  composer: HTMLElement,
  press: { retry(): void; older(): void },
) {
  const element = el('section', { className: 'task-activity' });
  element.hidden = true;
  const heading = el('h2', { textContent: 'Activity' });
  // One picker per window, kept as the detail view switches tasks.
  const filter = createPicker({
    className: 'quiet small',
    label: 'Filter activity by who made the change',
    choices: [
      { value: 'everyone', text: 'Everyone' },
      { value: 'user', text: 'You' },
      { value: 'assistant', text: 'Assistant' },
      { value: 'agent', text: 'Agents' },
    ],
    value: 'everyone',
  });
  const header = el(
    'div',
    { className: 'task-activity-header' },
    heading,
    filter,
  );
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
  element.append(header, composer, list, status, retry, older);
  return { element, filter, list, status, retry, older };
}

type Parts = ReturnType<typeof sectionParts>;

/** What the section shows of the open task. */
interface Shown {
  entries: TaskActivityEntry[];
  /** Whether older entries remain to load. */
  more: boolean;
  /** The latest entries could not be loaded. */
  failed: boolean;
  /** Older entries could not be loaded; Show older tries again. */
  olderFailed: boolean;
  loaded: boolean;
  loadingOlder: boolean;
}

const nothingShown = (): Shown => ({
  entries: [],
  more: false,
  failed: false,
  olderFailed: false,
  loaded: false,
  loadingOlder: false,
});

/** What the section draws. */
interface ActivityState extends Shown {
  openRun(id: string): void;
  comments: TaskComments;
  now: Date;
}

/** Calls `seen` whenever `element` scrolls into view. */
function whenSeen(element: HTMLElement, seen: () => void): void {
  if (typeof IntersectionObserver === 'undefined') return;
  new IntersectionObserver((changes) => {
    if (changes.some((change) => change.isIntersecting)) seen();
  }).observe(element);
}

/** Draws the entries and the line under them, keeping focus where it was. */
function drawActivity(
  { element, filter, list, status, retry, older }: Parts,
  state: ActivityState,
): void {
  // A redraw must not drop focus from a run link, Show older or Try again.
  const active = document.activeElement as HTMLElement | null;
  const focused = active?.dataset.focusKey;
  const { failed } = state;
  const filtered = filter.value !== 'everyone';
  const entries = filtered
    ? state.entries.filter((entry) => entry.actor.kind === filter.value)
    : state.entries;
  placeItems(
    list,
    entries.map((entry) =>
      entry.comment
        ? state.comments.item(entry, state.now)
        : entryItem(entry, state),
    ),
  );
  // A hidden comment may have an edit in progress.
  state.comments.keep(state.entries);
  list.hidden = entries.length === 0;
  retry.hidden = !failed;
  older.hidden = !state.more || failed;
  older.textContent = state.loadingOlder
    ? 'Loading older activity…'
    : 'Show older activity';
  status.textContent = statusText({
    ...state,
    filtered,
    empty: entries.length === 0,
  });
  status.hidden = status.textContent === '';
  const again =
    focused &&
    element.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(focused)}"]`,
    );
  if (again && !again.hidden) again.focus();
  // Show older or Try again went once its work was done: the list takes over.
  else if (active && element.contains(active) && active.hidden)
    (list.hidden ? filter : list).focus();
}

/** What the line under the list says, if anything. */
function statusText(state: {
  failed: boolean;
  olderFailed: boolean;
  loaded: boolean;
  empty: boolean;
  filtered: boolean;
  more: boolean;
}): string {
  if (state.failed) return 'Could not load the activity.';
  if (state.olderFailed) return 'Could not load older activity.';
  if (state.loaded && state.empty && state.filtered)
    return state.more
      ? 'No matches in the activity loaded so far.'
      : 'No matching activity. Choose Everyone to see all activity.';
  if (state.loaded && state.empty)
    return 'Nothing has happened to this task since Ariadne began keeping its activity.';
  return '';
}

/**
 * A task's activity, newest first: what changed, who changed it (the user,
 * the assistant or an agent run, which links to the run) and when, and the
 * comments on it, with a box to write one. Loads the latest entries, then
 * older ones as the list scrolls into view or on Show older, and follows
 * the task's changes from every window and agent.
 */
export function createTaskActivity({
  api,
  openRun,
  related = () => [],
  now = () => new Date(),
  ...options
}: TaskActivityOptions): TaskActivity {
  const comments = createTaskComments({
    ...options,
    api,
    openRun,
    apply: (entry) => {
      if (entry.taskId !== taskId) return;
      shown.entries = withEntry(shown.entries, entry);
      draw();
      // Loads on their way may have left before the change.
      void load('latest');
    },
  });
  const parts = sectionParts(comments.composer, {
    retry: () => void load('latest'),
    older: () => void load('older'),
  });
  const { element, list, older } = parts;

  let taskId: string | undefined;
  let shown = nothingShown();
  /** Loads of the latest entries; a change of task drops them. */
  const latest = latestAnswer();
  /** Loads of older entries; a change of task drops them. */
  const olderLoads = latestAnswer();

  // Loads older entries as Show older scrolls into view.
  whenSeen(older, () => void load('older'));

  const draw = () =>
    drawActivity(parts, { ...shown, openRun, comments, now: now() });

  parts.filter.addEventListener('change', draw);

  async function load(which: 'latest' | 'older'): Promise<void> {
    const id = taskId;
    if (!id) return;
    if (which === 'older') {
      const last = shown.entries.at(-1);
      if (!shown.more || !last || shown.loadingOlder) return;
      const asked = olderLoads.ask();
      shown.loadingOlder = true;
      older.setAttribute('aria-busy', 'true');
      draw();
      try {
        const page = await api.call('tasks.activity', {
          taskId: id,
          before: last.id,
        });
        if (asked.stale()) return;
        shown.entries = [...shown.entries, ...page.entries];
        shown.more = page.more;
        shown.olderFailed = false;
      } catch (error) {
        if (asked.stale()) return;
        shown.olderFailed = true;
        console.warn(
          '[activity] could not load older entries',
          errorText(error),
        );
      } finally {
        if (!asked.stale()) {
          shown.loadingOlder = false;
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
      const merged = withLatest(shown, page);
      shown = { ...shown, ...merged, failed: false, loaded: true };
    } catch (error) {
      if (asked.stale()) return;
      shown.failed = true;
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
      shown = nothingShown();
      older.removeAttribute('aria-busy');
      element.hidden = id === undefined;
      list.setAttribute('aria-label', key ? `Activity of ${key}` : 'Activity');
      comments.show(id, key);
      draw();
      if (id) await load('latest');
    },
    refresh: () => load('latest'),
    startComment: () => comments.start(),
  };
}
