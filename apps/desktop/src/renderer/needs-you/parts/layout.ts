import type { NeedsYouOrder } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { createEmptyState, type EmptyState } from '../../empty-state.ts';
import { icon } from '../../icons.ts';
import { createMenuButton, type MenuChoice } from '../../menu-button.ts';
import { createViewHead } from '../../view-head.ts';

/** What the order menu calls each order. */
const ORDER_NAMES: Record<NeedsYouOrder, string> = {
  urgent: 'Most urgent first',
  newest: 'Newest first',
};

interface OrderChoice extends MenuChoice {
  order: NeedsYouOrder;
}

export interface NeedsYouLayout {
  /** The order the list is in, as the user last picked it. */
  readonly order: NeedsYouOrder;
  title: HTMLHeadingElement;
  markAll: HTMLButtonElement;
  columns: HTMLElement;
  loading: HTMLElement;
  empty: EmptyState;
  /** Says the filters hide everything that waits, with Clear filters. */
  filteredEmpty: EmptyState;
  /** Tells screen readers what changed, such as how many are selected. */
  announce(text: string): void;
  /** Says the host is away, or why the list didn't load, with Try again. */
  showStatus(connected: boolean, error: string | undefined): void;
}

/** Where the order the user picked is kept between launches. */
const ORDER_KEY = 'ariadne:needs-you-order';

export interface LayoutOptions {
  root: HTMLElement;
  /** The user picked another order. */
  orderChanged(): void;
  markAllRead(): void;
  retry(): void;
  openRuns(): void;
  clearFilters(): void;
  /** The Filter button, its chips and Clear, under the header. */
  filters: HTMLElement;
  /** The bar that acts on the items selected, above the list. */
  pickBar: HTMLElement;
  /** The list and the chosen item, side by side. */
  list: HTMLElement;
  pane: HTMLElement;
}

/**
 * The view's frame: its header with Mark all read and the order menu, the
 * filters, a line for the host's state, and the list beside the item, which
 * the view fills.
 */
export function createLayout(options: LayoutOptions): NeedsYouLayout {
  let order: NeedsYouOrder =
    localStorage.getItem(ORDER_KEY) === 'newest' ? 'newest' : 'urgent';
  const markAll = el('button', {
    type: 'button',
    className: 'quiet',
    textContent: 'Mark all read',
  });
  markAll.addEventListener('click', options.markAllRead);
  const orderButton = el('button', {
    type: 'button',
    className: 'quiet needs-you-order',
  });
  const orderMenu = el('div', { className: 'menu', hidden: true });
  createMenuButton<OrderChoice>({
    button: orderButton,
    menu: orderMenu,
    label: 'Order',
    floating: true,
    choices: () =>
      (['urgent', 'newest'] as const).map((choice) => ({
        order: choice,
        label: ORDER_NAMES[choice],
        checked: choice === order,
      })),
    choose: (choice) => {
      order = choice.order;
      localStorage.setItem(ORDER_KEY, order);
      showOrder();
      options.orderChanged();
    },
  });
  const head = createViewHead(markAll, orderButton, orderMenu);
  head.title.textContent = 'Needs you';
  const statusText = el('span');
  const retry = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Try again',
    hidden: true,
  });
  retry.addEventListener('click', options.retry);
  const status = el(
    'p',
    { className: 'needs-you-status', hidden: true },
    statusText,
    retry,
  );
  status.setAttribute('role', 'status');
  const loading = el('p', {
    className: 'needs-you-placeholder',
    textContent: 'Loading what waits on you…',
  });
  const empty = createEmptyState({
    text: 'Nothing needs you. When an agent asks to use a tool, finishes work for you to review or fails, it shows here.',
    action: { label: 'Open Agent runs', run: options.openRuns },
    hidden: true,
  });
  const filteredEmpty = createEmptyState({
    text: 'Nothing matches these filters.',
    action: { label: 'Clear filters', run: options.clearFilters },
    hidden: true,
  });
  const announcer = el('div', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  const side = el(
    'nav',
    { className: 'needs-you-side' },
    loading,
    options.pickBar,
    options.list,
  );
  side.setAttribute('aria-label', 'Needs you');
  const columns = el(
    'div',
    { className: 'needs-you-columns' },
    side,
    options.pane,
  );
  options.root.append(
    head.element,
    el('div', { className: 'needs-you-filters' }, options.filters),
    status,
    empty.element,
    filteredEmpty.element,
    columns,
    announcer,
  );
  function showOrder(): void {
    orderButton.replaceChildren(ORDER_NAMES[order], icon('chevronDown'));
    orderButton.setAttribute('aria-label', `Order: ${ORDER_NAMES[order]}`);
  }
  showOrder();
  return {
    get order() {
      return order;
    },
    title: head.title,
    markAll,
    columns,
    loading,
    empty,
    filteredEmpty,
    announce(text) {
      announcer.textContent = text;
    },
    showStatus(connected, error) {
      const text = !connected
        ? 'Reconnecting… The list stays as it was; answers wait until Ariadne is back.'
        : error === undefined
          ? undefined
          : `Couldn’t load what waits on you: ${error}`;
      status.hidden = text === undefined;
      statusText.textContent = text ?? '';
      retry.hidden = !connected || error === undefined;
    },
  };
}
