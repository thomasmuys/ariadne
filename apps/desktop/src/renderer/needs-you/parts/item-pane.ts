import type {
  NeedsYouAnswer,
  NeedsYouItem,
  RunReviewDetails,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { KIND_NAMES, speakerOfItem, waitedWords } from '../state/rows.ts';
import { busyButtons } from './busy-buttons.ts';
import { createPermissionCard } from './permission-card.ts';
import {
  createReviewCard,
  type Conclusion,
  type ReviewCard,
} from './review-card.ts';

export interface ItemPaneOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** The project's name, for the header; undefined for none. */
  projectName(id: string | null): string | undefined;
  openRun(id: string): void;
  answer(item: NeedsYouItem, answer: NeedsYouAnswer): void;
  markDone(item: NeedsYouItem): void;
  conclude(item: NeedsYouItem, how: Conclusion): void;
  /** In a narrow window: back to the list. */
  back(): void;
}

export interface ItemPane {
  readonly element: HTMLElement;
  /**
   * Shows `item`, or what to do with none. The same item, unchanged, stays
   * as it is, so a note being typed or a button being pressed survives.
   */
  show(item: NeedsYouItem | undefined, now: Date): void;
  /** Says how many wait, on the narrow window's way back. */
  setCount(count: number): void;
  /** Turns its answers on or off: the host is away, or one is on its way. */
  setEnabled(enabled: boolean): void;
  /** The keys' actions on the item shown; false when it has none. */
  allow(): boolean;
  deny(): boolean;
  open(): boolean;
  done(): boolean;
  /** Puts the keyboard on the item's title. */
  focus(): void;
  /** Drops a review's changes still on their way. */
  cancel(): void;
}

/** A mark screen readers skip. */
function hiddenMark(text: string): HTMLElement {
  const mark = el('span', { textContent: text });
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

/** The item's header: where it is from, its title and how long it waited. */
function itemHeader(
  item: NeedsYouItem,
  project: string | undefined,
  open: () => void,
): { element: HTMLElement; title: HTMLHeadingElement; waited: HTMLElement } {
  const title = el('h2', {
    className: 'needs-you-title',
    tabIndex: -1,
    textContent: item.title,
  });
  const waited = el('span');
  const openButton = el(
    'button',
    {
      type: 'button',
      className: 'quiet needs-you-open',
      title: 'Open the run (O)',
    },
    icon('agents'),
    'Open run',
  );
  openButton.setAttribute('aria-keyshortcuts', 'O');
  openButton.hidden = item.runId === null;
  openButton.addEventListener('click', () => open());
  const element = el(
    'header',
    { className: 'needs-you-item-head' },
    el(
      'div',
      { className: 'needs-you-crumbs' },
      el('span', { textContent: project ?? 'No project' }),
      hiddenMark('›'),
      el('span', { textContent: KIND_NAMES[item.kind] }),
      openButton,
    ),
    title,
    el(
      'p',
      { className: 'needs-you-meta' },
      ...(item.harness
        ? [el('span', { textContent: speakerOfItem(item) })]
        : []),
      waited,
    ),
  );
  return { element, title, waited };
}

/** What every kind's card can do; the keys' answers where it has them. */
interface Card {
  readonly element: HTMLElement;
  setEnabled(enabled: boolean): void;
  allow?(): void;
  deny?(): void;
}

/** A run that failed: why, with Open run and Mark done. */
function failedCard(
  item: Extract<NeedsYouItem, { kind: 'failed' }>,
  { open, markDone }: { open(): void; markDone(): void },
): Card {
  const openButton = el('button', {
    type: 'button',
    className: 'primary',
    textContent: 'Open run',
    title: 'Open the run to reply or start again (O)',
  });
  openButton.setAttribute('aria-keyshortcuts', 'O');
  openButton.addEventListener('click', open);
  const done = el('button', {
    type: 'button',
    textContent: 'Mark done',
    title: 'Mark done: it leaves Needs you (E)',
  });
  done.setAttribute('aria-keyshortcuts', 'E');
  const busy = busyButtons(new Map([[done, 'Marking done…']]));
  done.addEventListener('click', () => {
    busy.press(done);
    markDone();
  });
  const element = el(
    'section',
    { className: 'needs-you-card' },
    el('h3', {
      className: 'needs-you-card-title',
      textContent: 'The run failed',
    }),
    el('p', {
      className: 'needs-you-error',
      textContent: item.error ?? 'It stopped on an error and said no more.',
    }),
    el('p', {
      className: 'needs-you-hint',
      textContent:
        'Reply in the run to try again, or mark it done. It leaves on its own after 7 days.',
    }),
    el('div', { className: 'needs-you-actions' }, openButton, done),
  );
  return { element, setEnabled: busy.setEnabled };
}

/** The card for `item`'s kind; a review's starts loading its changes. */
function cardFor(
  item: NeedsYouItem,
  options: ItemPaneOptions,
  {
    open,
    loadReview,
  }: { open(): void; loadReview(runId: string, card: ReviewCard): void },
): Card {
  switch (item.kind) {
    case 'permission':
      return createPermissionCard(item, {
        answer: (allow, message) =>
          options.answer(item, {
            kind: 'permission',
            allow,
            ...(message === undefined ? {} : { message }),
          }),
      });
    case 'review': {
      const review = createReviewCard(item, {
        openReview: open,
        conclude: (how) => options.conclude(item, how),
        markDone: () => options.markDone(item),
      });
      if (item.runId !== null) loadReview(item.runId, review);
      return review;
    }
    case 'failed':
      return failedCard(item, { open, markDone: () => options.markDone(item) });
  }
}

/** What a redraw compares: the item without what the list alone shows. */
function stampOf(item: NeedsYouItem): string {
  return JSON.stringify({ ...item, read: undefined, group: undefined });
}

/**
 * The chosen item and its answer, in place: its project and run, how long
 * it has waited, then a card for its kind: a permission prompt to allow or
 * deny, work to review, or a run that failed.
 */
export function createItemPane(options: ItemPaneOptions): ItemPane {
  const backButton = el('button', {
    type: 'button',
    className: 'quiet needs-you-back',
  });
  backButton.addEventListener('click', options.back);
  const body = el('div', { className: 'needs-you-item' });
  const element = el(
    'section',
    { className: 'needs-you-pane' },
    backButton,
    body,
  );
  element.setAttribute('aria-label', 'Chosen item');
  const details = latestAnswer();
  let shown: { item: NeedsYouItem; stamp: string } | undefined;
  let card: Card | undefined;
  let enabled = true;
  let title: HTMLHeadingElement | undefined;
  let waited: HTMLElement | undefined;

  function loadReview(runId: string, review: ReviewCard): void {
    const asked = details.ask();
    options.api.call('runs.review', { id: runId }).then(
      (answer: RunReviewDetails) => {
        if (!asked.stale()) review.showDetails(answer);
      },
      (error: unknown) => {
        if (!asked.stale())
          review.showDetails(
            error instanceof Error ? error : new Error(String(error)),
          );
      },
    );
  }

  function applyEnabled(): void {
    card?.setEnabled(enabled);
  }

  function open(): boolean {
    const runId = shown?.item.runId;
    if (runId === undefined || runId === null) return false;
    options.openRun(runId);
    return true;
  }

  return {
    element,
    show(item, now) {
      if (!item) {
        shown = undefined;
        card = undefined;
        title = undefined;
        details.drop();
        body.replaceChildren(
          el('p', {
            className: 'needs-you-placeholder',
            textContent: 'Pick an item to answer it here.',
          }),
        );
        return;
      }
      const stamp = stampOf(item);
      if (shown?.item.key === item.key && shown.stamp === stamp) {
        shown = { item, stamp };
        if (waited)
          waited.textContent = `Waiting ${waitedWords(item.waitingSince, now)}`;
        return;
      }
      shown = { item, stamp };
      details.drop();
      const head = itemHeader(item, options.projectName(item.projectId), () =>
        open(),
      );
      title = head.title;
      waited = head.waited;
      waited.textContent = `Waiting ${waitedWords(item.waitingSince, now)}`;
      card = cardFor(item, options, { open: () => open(), loadReview });
      body.replaceChildren(head.element, card.element);
      applyEnabled();
    },
    setCount(count) {
      backButton.textContent = `← Needs you (${count})`;
      backButton.setAttribute(
        'aria-label',
        `Back to Needs you, ${count} waiting`,
      );
    },
    setEnabled(value) {
      enabled = value;
      applyEnabled();
    },
    allow() {
      if (!card?.allow || !enabled) return false;
      card.allow();
      return true;
    },
    deny() {
      if (!card?.deny || !enabled) return false;
      card.deny();
      return true;
    },
    open,
    done() {
      const item = shown?.item;
      if (!item || item.kind === 'permission' || !enabled) return false;
      options.markDone(item);
      return true;
    },
    focus() {
      title?.focus();
    },
    cancel() {
      details.drop();
    },
  };
}
