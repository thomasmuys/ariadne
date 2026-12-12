import { button, el } from '../dom.ts';

/** The row over a calendar: Previous, Today and Next, its title, its ranges. */
export interface CalendarHead<Range extends string> {
  readonly element: HTMLElement;
  /** Shows the title and presses the range's button. */
  render(title: string, range: Range): void;
}

/**
 * Buttons to turn a calendar, its title, and the switch between its ranges
 * (day, week, month). Each button has a `calendar:` focus key (or `keys`), so a redraw
 * keeps the focus on it.
 */
export function createCalendarHead<Range extends string>({
  ranges,
  labels,
  label = 'Calendar range',
  keys = 'calendar',
  go,
  setRange,
}: {
  ranges: readonly Range[];
  labels: Record<Range, string>;
  /** The name of the switch between the ranges. */
  label?: string;
  /** What the buttons' focus keys start with, when two heads share a view. */
  keys?: string;
  /** Shows the next (1) or previous (-1) range, or today (0). */
  go(delta: number): void;
  setRange(range: Range): void;
}): CalendarHead<Range> {
  const navButton = (text: string, delta: number, key: string) => {
    const nav = button(text, () => go(delta), { className: 'small' });
    nav.dataset.focusKey = `${keys}:${key}`;
    return nav;
  };
  const previous = navButton('Previous', -1, 'previous');
  const next = navButton('Next', 1, 'next');
  const today = navButton('Today', 0, 'today');
  const title = el('h2', { className: 'calendar-title' });
  const modes = el('div', { className: 'segmented calendar-modes' });
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', label);
  const rangeButtons = ranges.map((value) => {
    const choice = button(labels[value], () => setRange(value));
    choice.dataset.mode = value;
    choice.dataset.focusKey = `${keys}:${value}`;
    return choice;
  });
  modes.append(...rangeButtons);
  const element = el(
    'div',
    { className: 'calendar-head' },
    el('div', { className: 'calendar-nav' }, previous, today, next),
    title,
    modes,
  );
  return {
    element,
    render(text, range) {
      title.textContent = text;
      const name = labels[range].toLowerCase();
      previous.setAttribute('aria-label', `Previous ${name}`);
      next.setAttribute('aria-label', `Next ${name}`);
      for (const choice of rangeButtons) {
        choice.setAttribute(
          'aria-pressed',
          String(choice.dataset.mode === range),
        );
      }
    },
  };
}
