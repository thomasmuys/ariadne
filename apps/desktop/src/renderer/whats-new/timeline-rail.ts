import { el } from '../dom.ts';
import {
  CHANGE_KINDS,
  dayLabel,
  kindOf,
  type BuildEntry,
  type DayEntry,
} from './changelog.ts';

const SHORT_DAY = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/**
 * A row's bars together are never wider than this many changes: a busy day
 * or build shares it out by kind, so its bars keep their proportions.
 */
const MAX_BARS = 8;

/** Rows Page Up and Page Down move. */
const PAGE = 10;

/** Where a rail row jumps to: a day, or one build. */
export type RailTarget = { day: string } | { build: number };

export interface TimelineRail {
  readonly element: HTMLElement;
  /** Marks the row for what the list shows at its top. */
  setCurrent(target: RailTarget | undefined): void;
}

/** How many changes wide each bar is drawn: counts shared out over `MAX_BARS`. */
export function barWidths(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= MAX_BARS) return [...counts];
  return counts.map((count) =>
    Math.max(1, Math.round((count * MAX_BARS) / total)),
  );
}

/** "2 new, 1 fixed": what a build or day changed, for its row's name. */
export function changeCounts(entry: Pick<BuildEntry, 'changes' | 'upkeep'>): {
  counts: { kind: string; label: string; count: number }[];
  words: string;
} {
  const counts = CHANGE_KINDS.map(({ kind, label }) => ({
    kind,
    label,
    count: entry.changes.filter((change) => kindOf(change) === kind).length,
  })).filter((item) => item.count > 0);
  const words = counts.map(
    (item) => `${item.count} ${item.label.toLowerCase()}`,
  );
  if (entry.upkeep > 0) words.push(`${entry.upkeep} behind the scenes`);
  return { counts, words: words.join(', ') || 'no changes listed' };
}

/** A row's bars: one per kind, as wide as its share of the changes. */
function bars(entry: Pick<BuildEntry, 'changes' | 'upkeep'>): HTMLElement {
  const { counts } = changeCounts(entry);
  const widths = barWidths(counts.map((item) => item.count));
  const box = el(
    'span',
    { className: 'timeline-bars' },
    ...counts.map(({ kind }, index) => {
      const bar = el('span', { className: `timeline-bar kind-${kind}` });
      bar.style.setProperty('--count', String(widths[index]));
      return bar;
    }),
  );
  box.setAttribute('aria-hidden', 'true');
  return box;
}

/** Up, Down, Page Up, Page Down, Home and End move focus between `rows`. */
function moveWithKeys(
  element: HTMLElement,
  rows: readonly HTMLButtonElement[],
  rove: (to: HTMLButtonElement) => void,
): void {
  element.addEventListener('keydown', (event) => {
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: Math.min(at + PAGE, rows.length - 1),
      PageUp: Math.max(at - PAGE, 0),
      Home: 0,
      End: rows.length - 1,
    };
    const index = to[event.key];
    const next = index === undefined ? undefined : rows[index];
    if (!next) return;
    event.preventDefault();
    rove(next);
    next.focus();
  });
}

/**
 * The timeline beside What's new: every day and its builds, newest first,
 * each build with bars for how many new, improved and fixed changes it has.
 * A click (or Enter) jumps the list there. One tab stop: Up, Down, Page Up,
 * Page Down, Home and End move between rows.
 */
export function createTimelineRail(
  days: readonly DayEntry[],
  jump: (target: RailTarget, byKeyboard: boolean) => void,
): TimelineRail {
  const rows: HTMLButtonElement[] = [];
  const rowFor = new Map<string, HTMLButtonElement>();

  function row({
    key,
    target,
    className,
    text,
    name,
    entry,
  }: {
    key: string;
    target: RailTarget;
    className: string;
    text: string;
    name: string;
    entry: Pick<BuildEntry, 'changes' | 'upkeep'>;
  }): HTMLButtonElement {
    const button = el(
      'button',
      { type: 'button', className, tabIndex: -1 },
      el('span', { className: 'timeline-label', textContent: text }),
      bars(entry),
    );
    button.setAttribute('aria-label', `${name}: ${changeCounts(entry).words}`);
    // A mouse click has a detail of 1 or more; Enter and Space have 0.
    button.addEventListener('click', (event) => {
      rove(button);
      jump(target, event.detail === 0);
    });
    rows.push(button);
    rowFor.set(key, button);
    return button;
  }

  // Each day, then its builds in a list of their own inside it.
  const list = el(
    'ul',
    { className: 'timeline-list' },
    ...days.map((day) => {
      const label = dayLabel(day.date, SHORT_DAY);
      return el(
        'li',
        {},
        row({
          key: `day:${day.date}`,
          target: { day: day.date },
          className: 'timeline-day',
          text: label,
          name: label,
          entry: day,
        }),
        el(
          'ul',
          {},
          ...day.builds.map((entry) =>
            el(
              'li',
              {},
              row({
                key: `build:${entry.build}`,
                target: { build: entry.build },
                className: 'timeline-build',
                text: String(entry.build),
                name: `Build ${entry.build}`,
                entry,
              }),
            ),
          ),
        ),
      );
    }),
  );
  const element = el('nav', { className: 'timeline-rail' }, list);
  element.setAttribute('aria-label', "What's new timeline");
  if (rows[0]) rows[0].tabIndex = 0;

  /** The row that takes Tab: the current one. */
  function rove(to: HTMLButtonElement): void {
    for (const button of rows) button.tabIndex = button === to ? 0 : -1;
  }

  moveWithKeys(element, rows, rove);

  let current: HTMLButtonElement | undefined;
  return {
    element,
    setCurrent(target) {
      const next =
        target &&
        rowFor.get(
          'day' in target ? `day:${target.day}` : `build:${target.build}`,
        );
      if (next === current) return;
      current?.removeAttribute('aria-current');
      current = next;
      if (!next) return;
      next.setAttribute('aria-current', 'location');
      // Never while the user is moving through the rail with the keys.
      if (!element.contains(document.activeElement)) rove(next);
      // Keep the row in the rail's own view, away from its edges, without
      // scrolling the page: centre it once it comes near one.
      const top = next.offsetTop - list.offsetTop;
      const room = next.offsetHeight * 2;
      if (
        top - room < element.scrollTop ||
        top + next.offsetHeight + room >
          element.scrollTop + element.clientHeight
      ) {
        element.scrollTop =
          top - (element.clientHeight - next.offsetHeight) / 2;
      }
    },
  };
}
