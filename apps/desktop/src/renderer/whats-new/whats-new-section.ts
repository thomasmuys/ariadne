import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import {
  buildOf,
  buildsSince,
  dayLabel,
  daysOf,
  groupChanges,
  parseChangelog,
  plainLine,
  upkeepLine,
  type BuildEntry,
  type Change,
  type Changelog,
  type DayEntry,
} from './changelog.ts';
import { createTimelineRail, type RailTarget } from './timeline-rail.ts';
import data from './changelog.json' with { type: 'json' };

/** The newest build whose changes the user has seen in this section. */
export const SEEN_KEY = 'ariadne:whats-new-seen';

/** How the list was last grouped: `build` (the default) or `day`. */
export const GROUPING_KEY = 'ariadne:whats-new-grouping';

export type Grouping = 'build' | 'day';

type WhatsNewApi = Pick<AriadneBridge, 'getUpdateState'>;

const DAY = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const WEEKDAY = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The New badge after a heading. */
function newBadge(heading: HTMLElement): void {
  heading.append(
    ' ',
    el('span', { className: 'nav-badge', textContent: 'New' }),
  );
}

/**
 * Changes grouped under New, Improved and Fixed (each a heading one level
 * below `level`), then the upkeep line.
 */
function drawChanges(
  entry: { changes: Change[]; upkeep: number },
  level: 'h3' | 'h4',
): HTMLElement[] {
  const groups = groupChanges(entry.changes).map((group) =>
    el(
      'div',
      { className: 'whats-new-group' },
      el(level === 'h3' ? 'h4' : 'h5', {
        className: `whats-new-kind kind-${group.kind}`,
        textContent: group.label,
      }),
      el(
        'ul',
        { className: 'whats-new-changes' },
        ...group.changes.map((change) =>
          el('li', { textContent: plainLine(change.text) }),
        ),
      ),
    ),
  );
  const upkeep = upkeepLine(entry);
  return upkeep
    ? [
        ...groups,
        el('p', { className: 'whats-new-upkeep', textContent: upkeep }),
      ]
    : groups;
}

/** One build's heading and its changes, grouped by kind. */
export function drawBuild(
  entry: BuildEntry,
  isNew: boolean,
  level: 'h3' | 'h4' = 'h3',
): HTMLElement {
  const heading = el(
    level,
    { className: 'whats-new-build' },
    `Build ${entry.build}`,
    el('span', {
      className: 'whats-new-date',
      textContent: ` · ${dayLabel(entry.date, DAY)}`,
    }),
  );
  if (isNew) newBadge(heading);
  const section = el(
    'section',
    { className: 'whats-new-entry' },
    heading,
    ...drawChanges(entry, level),
  );
  section.dataset.build = String(entry.build);
  return section;
}

/** One day's heading, the builds it spans, and all their changes by kind. */
export function drawDay(day: DayEntry, isNew: boolean): HTMLElement {
  const heading = el(
    'h3',
    { className: 'whats-new-build' },
    dayLabel(day.date, WEEKDAY),
  );
  if (isNew) newBadge(heading);
  const newest = day.builds[0]?.build;
  const oldest = day.builds.at(-1)?.build;
  const span = el('p', {
    className: 'whats-new-date',
    textContent:
      newest === oldest ? `Build ${newest}` : `Builds ${oldest} to ${newest}`,
  });
  const section = el(
    'section',
    { className: 'whats-new-entry' },
    heading,
    span,
    ...drawChanges(day, 'h3'),
  );
  section.dataset.day = day.date;
  return section;
}

/**
 * What a window shows of the changelog: which builds are new since the one
 * the user last looked at, and the line that says so. `seen` is undefined on
 * a first start, which marks nothing new.
 */
export function newSince(
  changelog: Changelog,
  seen: number | undefined,
  current: number | undefined,
): { builds: Set<number>; summary: string | undefined } {
  if (seen === undefined || current === undefined || seen >= current) {
    return { builds: new Set(), summary: undefined };
  }
  const builds = buildsSince(changelog, seen, current);
  return {
    builds: new Set(builds.map((entry) => entry.build)),
    summary: `New since build ${seen}, the one you had before: ${builds.length === 1 ? '1 build' : `${builds.length} builds`}.`,
  };
}

/** Where an entry of the list stands on the timeline: its day or build. */
function targetOf(entry: HTMLElement): RailTarget {
  return entry.dataset.day
    ? { day: entry.dataset.day }
    : { build: Number(entry.dataset.build) };
}

/** The first of `entries`, in list order, that is in the reading band. */
export function topEntry(
  entries: Iterable<Element>,
  shown: ReadonlySet<Element>,
): HTMLElement | undefined {
  for (const entry of entries) {
    if (shown.has(entry)) return entry as HTMLElement;
  }
  return undefined;
}

/** How long after a jump the rail keeps the row that was picked. */
const JUMP_HOLD_MS = 600;

/**
 * The timeline beside `list`: a row jumps the list to its build or day, and
 * the rail marks what the top of the list shows. `follow` after each redraw;
 * `focusEntry` puts focus on an entry's heading.
 */
function listRail(
  list: HTMLElement,
  changelog: Changelog,
  days: readonly DayEntry[],
  grouping: () => Grouping,
): {
  element: HTMLElement;
  follow(): void;
  focusEntry(target: RailTarget): void;
} {
  /** The day a build was made, as the list's days name it. */
  const dayOf = new Map(
    changelog.builds.map((entry) => [entry.build, entry.date]),
  );
  const rail = createTimelineRail(days, jump);
  /** Until then, the reading band doesn't move the mark off a picked row. */
  let heldUntil = 0;

  /** The list's entry for a build or day, in either grouping. */
  function entryOf(target: RailTarget): HTMLElement | null {
    if (grouping() === 'day') {
      const date = 'day' in target ? target.day : dayOf.get(target.build);
      return list.querySelector(`[data-day="${date}"]`);
    }
    const build =
      'build' in target
        ? target.build
        : days.find((day) => day.date === target.day)?.builds[0]?.build;
    return list.querySelector(`[data-build="${build}"]`);
  }

  function focusEntry(target: RailTarget): void {
    const heading =
      entryOf(target)?.querySelector<HTMLElement>('.whats-new-build');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  /** Scrolls the list to a rail row's build or day; keys also move focus. */
  function jump(target: RailTarget, byKeyboard: boolean): void {
    const entry = entryOf(target);
    if (!entry) return;
    heldUntil = performance.now() + JUMP_HOLD_MS;
    entry.scrollIntoView({ block: 'start' });
    rail.setCurrent(target);
    if (byKeyboard) focusEntry(target);
  }

  const shownEntries = new Set<Element>();
  const watcher =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver(
          (changes) => {
            for (const change of changes) {
              if (change.isIntersecting) shownEntries.add(change.target);
              else shownEntries.delete(change.target);
            }
            // The scroll a jump makes: the row picked stays marked, even
            // when the list's end keeps it from reaching the top.
            if (performance.now() < heldUntil) return;
            const top = topEntry(list.children, shownEntries);
            if (top) rail.setCurrent(targetOf(top));
          },
          // The band at the top of the window, where a reader is.
          { rootMargin: '0px 0px -70% 0px' },
        );

  return {
    element: rail.element,
    follow() {
      watcher?.disconnect();
      shownEntries.clear();
      for (const entry of list.children) watcher?.observe(entry);
    },
    focusEntry,
  };
}

/** How the list was last grouped, or by build. */
function storedGrouping(): Grouping {
  try {
    return localStorage.getItem(GROUPING_KEY) === 'day' ? 'day' : 'build';
  } catch {
    return 'build';
  }
}

/** The build number stored as seen, if one is. */
function storedSeen(): number | undefined {
  const value = Number(localStorage.getItem(SEEN_KEY));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Draws the changelog into `root` and, after an update, marks the section
 * (and the Settings button) until the user opens it. Returns what to do
 * when the section shows.
 */
export function createWhatsNew(
  root: HTMLElement,
  api: WhatsNewApi,
  attention: (reason: string | undefined) => void,
  changelog: Changelog = parseChangelog(data),
): { show(): void; hide(): void } {
  let current: number | undefined;
  /** The section shows now: what is new is seen as soon as it is known. */
  let shown = false;
  const summary = el('p', { className: 'whats-new-summary', hidden: true });
  const list = el('div', { className: 'whats-new-list' });
  let grouping = storedGrouping();
  /** The builds marked New and the line that says so, kept for redraws. */
  let fresh = new Set<number>();
  let line: string | undefined;
  const days = daysOf(changelog.builds);

  const switches = (['build', 'day'] as const).map((value) =>
    button(value === 'build' ? 'By build' : 'By day', () => {
      if (grouping === value) return;
      grouping = value;
      try {
        localStorage.setItem(GROUPING_KEY, value);
      } catch {
        // Not kept: the list still switches.
      }
      draw();
    }),
  );
  const groupBy = el(
    'div',
    { className: 'task-layouts whats-new-grouping' },
    ...switches,
  );
  groupBy.setAttribute('role', 'group');
  groupBy.setAttribute('aria-label', 'Group changes');
  const rail = listRail(list, changelog, days, () => grouping);
  root.append(
    summary,
    groupBy,
    el('div', { className: 'whats-new-body' }, list, rail.element),
  );
  // Another window switched: follow it. draw() keeps focus in the list.
  window.addEventListener('storage', (event) => {
    if (event.key !== GROUPING_KEY) return;
    const next = storedGrouping();
    if (next === grouping) return;
    grouping = next;
    draw();
  });

  function draw(): void {
    summary.hidden = line === undefined;
    summary.textContent = line ?? '';
    switches.forEach((control, index) => {
      control.setAttribute(
        'aria-pressed',
        String((index === 0 ? 'build' : 'day') === grouping),
      );
    });
    // A redraw replaces the entries: focus on one moves to its new heading.
    const focused =
      document.activeElement?.closest<HTMLElement>('.whats-new-entry');
    const refocus =
      focused && list.contains(focused) ? targetOf(focused) : undefined;
    list.replaceChildren(
      ...(grouping === 'day'
        ? days.map((day) =>
            drawDay(
              day,
              day.builds.some((entry) => fresh.has(entry.build)),
            ),
          )
        : changelog.builds.map((entry) =>
            drawBuild(entry, fresh.has(entry.build)),
          )),
    );
    rail.follow();
    if (refocus) rail.focusEntry(refocus);
  }
  draw();

  void api.getUpdateState().then(
    (state) => {
      current = state ? buildOf(state.current) : undefined;
      if (current === undefined) return;
      const seen = storedSeen();
      // A first start, or a build older than the last one seen (rolled back).
      if (seen === undefined || seen > current) {
        localStorage.setItem(SEEN_KEY, String(current));
        return;
      }
      const since = newSince(changelog, seen, current);
      if (since.summary === undefined) return;
      fresh = since.builds;
      line = since.summary;
      draw();
      if (shown) markSeen();
      else attention(`Ariadne updated to build ${current}. See what's new.`);
    },
    // Without the build number nothing is marked new; the list still shows.
    () => undefined,
  );

  /** Seen: the mark goes, and the New labels stay until the next start. */
  function markSeen(): void {
    if (current === undefined) return;
    localStorage.setItem(SEEN_KEY, String(current));
    attention(undefined);
  }

  return {
    show() {
      shown = true;
      markSeen();
    },
    hide() {
      shown = false;
    },
  };
}

/** Settings > What's new: every build's changes, newest first, by build or by day. */
export const whatsNewSection: SettingsSection = {
  id: 'whats-new',
  label: "What's new",
  group: 'Ariadne',
  description: 'What each build of Ariadne changed, newest first.',
  keywords: ['changelog', 'changes', 'release notes', 'builds', 'version'],
  mount(root, { api, attention }) {
    return createWhatsNew(root, api, attention);
  },
};
