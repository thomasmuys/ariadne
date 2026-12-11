import {
  activityItemName,
  activityVerb,
  actorText,
  MAX_PROJECT_ACTIVITY_PAGE,
  RECENT_ACTIVITY_DAYS,
  type HostEvent,
  type ProjectActivityEntry,
  type RpcParams,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { activityTime } from '../task-activity/activity-text.ts';

/** Entries the feed loads at first, and with each Show older. */
export const FEED_PAGE = 10;
const OLDER_PAGE = 20;

/** How long the feed waits for changes to settle before loading again. */
export const FEED_SETTLE_MS = 400;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ActivityFeedOptions {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  openPage(id: string): void;
  openTask(id: string): void;
  /** Opens a run; left out, runs show without a link. */
  openRun?: (id: string) => void;
  /** The time, for tests. */
  now?: () => Date;
}

export interface ActivityFeed {
  /** The Activity section, heading included. */
  readonly element: HTMLElement;
  /** The heading, which a command focuses. */
  readonly heading: HTMLElement;
  /**
   * Shows project `projectId`'s activity, loading it unless it shows
   * already; undefined stops it, dropping late answers and events.
   */
  show(projectId: string | undefined): void;
  /** Loads the shown entries again, as after a reconnect. */
  refresh(): Promise<void>;
}

type Load = 'loading' | 'loaded' | 'failed';

/** Whether a host event may add to the feed of project `projectId`. */
export function touchesFeed(event: HostEvent, projectId: string): boolean {
  switch (event.event) {
    case 'projects.activity':
      return event.data.projectId === projectId;
    case 'runs.changed':
      return (
        event.data.run.projectId === projectId &&
        event.data.run.endedAt !== null
      );
    case 'tasks.changed': {
      // Only a task of the project that is done now, or one gone, can
      // change the feed; a change too big to list may be anything.
      const rows = event.data.rows;
      return (
        !rows ||
        rows.removed.length > 0 ||
        rows.changed.some(
          (task) => task.projectId === projectId && task.status === 'done',
        )
      );
    }
    case 'pages.changed': {
      // A page of the project renamed, moved or trashed changes its entries.
      const rows = event.data.rows;
      return (
        !rows ||
        rows.removed.length > 0 ||
        rows.changed.some((page) => page.projectId === projectId)
      );
    }
    default:
      return false;
  }
}

interface Openers {
  openPage(id: string): void;
  openTask(id: string): void;
  openRun: ((id: string) => void) | undefined;
}

/** One entry: who did what to which item, and when, opening the item. */
function entryRow(
  entry: ProjectActivityEntry,
  { openPage, openTask, openRun }: Openers,
  now: Date,
): HTMLElement {
  const { item } = entry;
  const open =
    item.kind === 'page'
      ? () => openPage(item.pageId)
      : item.kind === 'task'
        ? () => openTask(item.taskId)
        : openRun && (() => openRun(item.runId));
  const sentence = el(
    'span',
    { className: 'home-activity-text' },
    el('span', {
      className: 'home-activity-who',
      textContent: actorText(entry.actor),
    }),
    el('span', {
      className: 'home-activity-what',
      textContent: ` ${activityVerb(item)} `,
    }),
    el('span', {
      className: 'home-activity-name',
      textContent: activityItemName(item),
    }),
  );
  const time = el('time', {
    className: 'home-activity-time',
    dateTime: entry.at,
    textContent: activityTime(entry.at, now),
  });
  const row = open
    ? button('', open, { className: 'home-item' })
    : el('div', { className: 'home-item' });
  row.dataset.focusKey = `activity:${entry.id}`;
  row.append(sentence, time);
  return el('li', {}, row);
}

/**
 * What the feed asks for: the last week (or back to the oldest entry shown,
 * if older ones were loaded), or the next page after the oldest shown.
 */
export function feedQuery({
  projectId,
  kind,
  shown,
  now,
}: {
  projectId: string;
  kind: 'head' | 'older';
  shown: readonly ProjectActivityEntry[];
  now: Date;
}): RpcParams<'projects.activity'> {
  const utcOffsetMinutes = -now.getTimezoneOffset();
  const last = shown.at(-1);
  if (kind === 'older') {
    // With nothing this week shown, everything there is is older.
    const after = last ? { before: last } : {};
    return { projectId, ...after, limit: OLDER_PAGE, utcOffsetMinutes };
  }
  const week = new Date(
    now.getTime() - RECENT_ACTIVITY_DAYS * DAY_MS,
  ).toISOString();
  const since = last && last.at < week ? last.at : week;
  const limit = Math.min(
    MAX_PROJECT_ACTIVITY_PAGE,
    Math.max(FEED_PAGE, shown.length + FEED_PAGE),
  );
  return { projectId, since, limit, utcOffsetMinutes };
}

/**
 * A project's Activity on its home: pages changed, tasks finished and runs
 * ended, newest first, with who did each. It starts with the last seven
 * days, pages in older entries on Show older, and loads again when the
 * host says something new happened in the project.
 */
export function createActivityFeed({
  api,
  openPage,
  openTask,
  openRun,
  now = () => new Date(),
}: ActivityFeedOptions): ActivityFeed {
  const element = el('section', { className: 'home-section home-activity' });
  const heading = el('h2', { textContent: 'Activity', tabIndex: -1 });
  // The home finds it again after a redraw, as the command left it there.
  heading.dataset.focusKey = 'activity';
  const list = el('ul', { className: 'home-activity-list' });
  list.setAttribute('aria-label', 'Activity');
  const status = el('p', { className: 'hint' });
  const retry = button('Try again', () => void load('head'));
  retry.dataset.focusKey = 'activity-retry';
  const older = button('Show older', () => {
    // Busy, it keeps the keyboard (a disabled button would drop it).
    if (!busy) void load('older');
  });
  older.className = 'quiet small home-activity-older';
  older.dataset.focusKey = 'activity-older';
  element.append(heading, status, retry, list, older);

  let projectId: string | undefined;
  let entries: ProjectActivityEntry[] = [];
  let more = false;
  let state: Load = 'loading';
  /** The load on its way, which Show older waits out. */
  let busy = false;
  /** The last Show older failed: said until a load works. */
  let olderFailed = false;
  /** Where the keyboard goes at the next redraw: the first older entry. */
  let focusNext: string | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  const loads = latestAnswer(() => projectId !== undefined);
  const guard = holdWhilePressed(element, render);
  const openers = { openPage, openTask, openRun };

  function render(): void {
    if (guard.held()) return;
    const inside = element.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.focusKey
      : undefined;
    const focused = inside && (focusNext ?? inside);
    focusNext = undefined;
    const failed = state === 'failed';
    retry.hidden = !failed;
    status.hidden = state === 'loaded' && entries.length > 0 && !olderFailed;
    status.textContent =
      state === 'loading'
        ? 'Loading…'
        : failed
          ? 'Couldn’t load the activity. Check that Ariadne is connected.'
          : olderFailed
            ? 'Couldn’t load older entries. Try Show older again.'
            : `Nothing happened in the last ${RECENT_ACTIVITY_DAYS} days.`;
    list.hidden = entries.length === 0;
    list.replaceChildren(
      ...entries.map((entry) => entryRow(entry, openers, now())),
    );
    older.hidden = !more || state !== 'loaded';
    older.setAttribute('aria-disabled', String(busy));
    older.textContent = busy ? 'Loading…' : 'Show older';
    if (focused) {
      const again = element.querySelector<HTMLElement>(
        `[data-focus-key="${CSS.escape(focused)}"]`,
      );
      // What went away or hid (an entry, Show older on the last page, Try
      // again) leaves the keyboard on the heading.
      (again && !again.hidden ? again : heading).focus();
    }
  }

  async function load(kind: 'head' | 'older'): Promise<void> {
    const id = projectId;
    if (id === undefined) return;
    clearTimeout(settle);
    const mine = loads.ask();
    busy = true;
    if (state === 'failed') state = 'loading';
    render();
    try {
      const answer = await api.call(
        'projects.activity',
        feedQuery({ projectId: id, kind, shown: entries, now: now() }),
      );
      if (mine.stale()) return;
      const first = answer.entries[0];
      if (kind === 'older' && first) focusNext = `activity:${first.id}`;
      entries =
        kind === 'older' ? [...entries, ...answer.entries] : answer.entries;
      more = answer.more;
      state = 'loaded';
      olderFailed = false;
    } catch {
      // Said in the section, with Try again; a reconnect loads again too.
      if (mine.stale()) return;
      if (state !== 'loaded') state = 'failed';
      else if (kind === 'older') olderFailed = true;
    }
    busy = false;
    render();
  }

  api.onHostEvent((event) => {
    if (projectId === undefined || !touchesFeed(event, projectId)) return;
    clearTimeout(settle);
    settle = setTimeout(() => void load('head'), FEED_SETTLE_MS);
  });

  return {
    element,
    heading,
    show(next) {
      if (next === projectId) {
        // The times it shows may have moved on.
        if (next !== undefined && state !== 'loading') render();
        return;
      }
      projectId = next;
      clearTimeout(settle);
      loads.drop();
      entries = [];
      more = false;
      busy = false;
      olderFailed = false;
      state = 'loading';
      render();
      if (next !== undefined) void load('head');
    },
    refresh: () => load('head'),
  };
}
