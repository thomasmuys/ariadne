import {
  MAX_NEEDS_YOU_KEYS,
  needsAnswer,
  type NeedsYouItem,
} from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { plural } from '../../plural.ts';
import { didAction } from '../../tips/actions.ts';
import {
  clicked,
  kept,
  NOTHING,
  type ClickKeys,
  type Selected,
} from '../../task-selection/task-selection.ts';

export interface Picks {
  /** The bar that acts on the items selected; shown while any are. */
  readonly bar: HTMLElement;
  /** The items selected. */
  readonly keys: ReadonlySet<string>;
  has(key: string): boolean;
  /** A click on an item's row: Ctrl toggles it, Shift adds a range. */
  click(key: string, keys: ClickKeys): void;
  /** X: selects the item, or unselects it. */
  toggle(key: string): void;
  /**
   * Ctrl+A: selects every item listed (up to what one change takes);
   * false when none is.
   */
  all(): boolean;
  /** Escape: selects nothing; false when nothing was. */
  clear(): boolean;
  /**
   * Keeps only items still listed, and draws the bar for `items` (those
   * selected), turned off while `enabled` is false.
   */
  draw(items: readonly NeedsYouItem[], enabled: boolean): void;
}

export interface PicksOptions {
  /** The items listed, top to bottom. */
  order(): string[];
  /** The selection changed: the list draws again. */
  changed(): void;
  markDone(): void;
  /** Marks the selected items read, or unread when all are read. */
  toggleRead(): void;
  /** Tells screen readers what changed. */
  announce(text: string): void;
}

/** `1 item` or `3 items`. */
const itemsWord = (count: number) => plural(count, 'item');

/**
 * Several items picked at once (X, Ctrl-click, Shift-click, Ctrl+A), and the
 * bar that marks them done, read or unread together. Never answered at once:
 * each permission prompt is read before it runs.
 */
export function createPicks(options: PicksOptions): Picks {
  let state: Selected = NOTHING;
  const count = el('span', { className: 'needs-you-picked' });
  count.setAttribute('role', 'status');
  const done = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Mark done',
  });
  done.setAttribute('aria-keyshortcuts', 'E');
  done.addEventListener('click', () => {
    if (done.getAttribute('aria-disabled') !== 'true') options.markDone();
  });
  const read = el('button', { type: 'button', className: 'quiet small' });
  read.setAttribute('aria-keyshortcuts', 'U');
  read.addEventListener('click', () => {
    if (read.getAttribute('aria-disabled') !== 'true') options.toggleRead();
  });
  // Short, so the bar fits on one line in the list's column.
  const clear = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Clear',
    title: 'Clear selection (Esc)',
  });
  clear.setAttribute('aria-label', 'Clear selection');
  clear.setAttribute('aria-keyshortcuts', 'Escape');
  clear.addEventListener('click', () => {
    select(NOTHING);
    options.announce('Selection cleared.');
  });
  const bar = el(
    'div',
    { className: 'needs-you-pick-bar', hidden: true },
    count,
    done,
    read,
    clear,
  );
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Selected items');

  function select(next: Selected): void {
    state = next;
    if (state.ids.size >= 2) didAction('needs-you-picked');
    options.changed();
  }

  return {
    bar,
    get keys() {
      return state.ids;
    },
    has: (key) => state.ids.has(key),
    click(key, keys) {
      select(clicked(state, options.order(), key, keys));
    },
    toggle(key) {
      select(
        clicked(state, options.order(), key, { toggle: true, range: false }),
      );
    },
    all() {
      const order = options.order();
      if (order.length === 0) return false;
      const taken = order.slice(0, MAX_NEEDS_YOU_KEYS);
      select({ ids: new Set(taken), anchor: undefined });
      options.announce(`${itemsWord(taken.length)} selected.`);
      return true;
    },
    clear() {
      if (state.ids.size === 0) return false;
      select(NOTHING);
      options.announce('Selection cleared.');
      return true;
    },
    draw(items, enabled) {
      state = kept(state, options.order());
      bar.hidden = items.length === 0;
      if (items.length === 0) return;
      const text = `${itemsWord(items.length)} selected`;
      if (count.textContent !== text) count.textContent = text;
      const askOnly = items.every((item) => needsAnswer(item.kind));
      done.setAttribute('aria-disabled', String(!enabled || askOnly));
      done.title = askOnly
        ? 'Permission prompts wait for your answer: allow or deny each one'
        : 'Mark done (E)';
      const unread = items.some((item) => !item.read);
      read.textContent = unread ? 'Mark read' : 'Mark unread';
      read.title = `${read.textContent} (U)`;
      read.setAttribute('aria-disabled', String(!enabled));
    },
  };
}
