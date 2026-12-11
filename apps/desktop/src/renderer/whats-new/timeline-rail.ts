import { el } from '../dom.ts';
import {
  CHANGE_KINDS,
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

/** Bars no wider than this many changes, so one big build can't fill the rail. */
const MAX_BAR = 6;

/** Where a rail row jumps to: a day, or one build. */
export type RailTarget = { day: string } | { build: number };

export interface TimelineRail {
  readonly element: HTMLElement;
  /** Marks the row for what the list shows at its top. */
  setCurrent(target: RailTarget | undefined): void;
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

/** A row's bars: one per kind, as wide as its count. */
function bars(entry: Pick<BuildEntry, 'changes' | 'upkeep'>): HTMLElement {
  const box = el(
    'span',
    { className: 'timeline-bars' },
    ...changeCounts(entry).counts.map(({ kind, count }) => {
      const bar = el('span', { className: `timeline-bar kind-${kind}` });
      bar.style.setProperty('--count', String(Math.min(count, MAX_BAR)));
      return bar;
    }),
  );
  box.setAttribute('aria-hidden', 'true');
  return box;
}

/**
 * The timeline beside What's new: every day and its builds, newest first,
 * each build with bars for how many new, improved and fixed changes it has.
 * A click (or Enter) jumps the list there. One tab stop: Up, Down, Home and
 * End move between rows.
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
  }): HTMLLIElement {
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
    return el('li', {}, button);
  }

  const list = el(
    'ul',
    { className: 'timeline-list' },
    ...days.flatMap((day) => {
      const label = SHORT_DAY.format(new Date(`${day.date}T00:00:00Z`));
      return [
        row({
          key: `day:${day.date}`,
          target: { day: day.date },
          className: 'timeline-day',
          text: label,
          name: label,
          entry: day,
        }),
        ...day.builds.map((entry) =>
          row({
            key: `build:${entry.build}`,
            target: { build: entry.build },
            className: 'timeline-build',
            text: String(entry.build),
            name: `Build ${entry.build}`,
            entry,
          }),
        ),
      ];
    }),
  );
  const element = el('nav', { className: 'timeline-rail' }, list);
  element.setAttribute('aria-label', 'Timeline');
  if (rows[0]) rows[0].tabIndex = 0;

  /** The row that takes Tab: the current one. */
  function rove(to: HTMLButtonElement): void {
    for (const button of rows) button.tabIndex = button === to ? 0 : -1;
  }

  element.addEventListener('keydown', (event) => {
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next =
      event.key === 'ArrowDown'
        ? rows[at + 1]
        : event.key === 'ArrowUp'
          ? rows[at - 1]
          : event.key === 'Home'
            ? rows[0]
            : event.key === 'End'
              ? rows.at(-1)
              : undefined;
    if (!next) return;
    event.preventDefault();
    rove(next);
    next.focus();
  });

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
