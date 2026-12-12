import type { NeedsYouItem, RunReviewDetails } from '@ariadne/contracts';
import { armOnce } from '../../armed-button.ts';
import { el } from '../../dom.ts';
import { reviewFacts } from '../state/review-facts.ts';
import { busyButtons } from './busy-buttons.ts';

type ReviewItem = Extract<NeedsYouItem, { kind: 'review' }>;

/** How the user settles a run's work from Needs you. */
export type Conclusion = 'keep' | 'pull' | 'discard';

export interface ReviewCard {
  readonly element: HTMLElement;
  /** Shows what `runs.review` sent, or why it couldn't be read. */
  showDetails(details: RunReviewDetails | Error): void;
  setEnabled(enabled: boolean): void;
}

export interface ReviewCardOptions {
  /** Opens the run's own review, with its full diff. */
  openReview(): void;
  conclude(how: Conclusion): void;
  markDone(): void;
}

/** What the card says about the work, or why it couldn't be read. */
function detailsNodes(details: RunReviewDetails | Error): HTMLElement[] {
  if (details instanceof Error)
    return [
      el('p', {
        className: 'needs-you-hint',
        textContent: `Couldn’t read the changes: ${details.message} Open review shows them in the run.`,
      }),
    ];
  const facts = reviewFacts(details);
  const files = facts.files.map((file) => el('li', { textContent: file }));
  if (facts.more)
    files.push(
      el('li', { className: 'needs-you-hint', textContent: facts.more }),
    );
  return [
    ...(details.summary
      ? [
          el('h4', { textContent: 'Summary' }),
          el('p', {
            className: 'needs-you-summary',
            textContent: details.summary,
          }),
        ]
      : []),
    el('h4', { textContent: facts.changes }),
    ...(files.length > 0
      ? [el('ul', { className: 'needs-you-files' }, ...files)]
      : []),
    el('p', {
      className: facts.checksFailed
        ? 'needs-you-checks failed'
        : 'needs-you-checks',
      textContent: facts.checks,
    }),
  ];
}

/**
 * Work ready for review: the agent's summary, what changed and how its
 * checks went, with Open review, Keep branch, Open pull request, Discard
 * (on a second press) and Mark done.
 */
export function createReviewCard(
  item: ReviewItem,
  { openReview, conclude, markDone }: ReviewCardOptions,
): ReviewCard {
  const body = el('div', { className: 'needs-you-review' });
  body.append(
    el('p', {
      className: 'needs-you-hint',
      textContent: 'Loading the changes…',
    }),
  );
  const openButton = el('button', {
    type: 'button',
    className: 'primary',
    textContent: 'Open review',
    title: 'Open review, with every change (O)',
  });
  openButton.setAttribute('aria-keyshortcuts', 'O');
  openButton.addEventListener('click', openReview);
  const keepButton = el('button', {
    type: 'button',
    textContent: 'Keep branch',
  });
  keepButton.addEventListener('click', () => {
    busy.press(keepButton);
    conclude('keep');
  });
  const pullButton = el('button', {
    type: 'button',
    textContent: 'Open pull request',
  });
  pullButton.addEventListener('click', () => {
    busy.press(pullButton);
    conclude('pull');
  });
  const discardButton = el('button', {
    type: 'button',
    className: 'danger',
    textContent: 'Discard',
  });
  armOnce(discardButton, {
    armedText: 'Click again to discard',
    armedLabel: 'Click again to discard the branch and its changes',
    onConfirm: () => {
      busy.press(discardButton);
      conclude('discard');
    },
  });
  const doneButton = el('button', {
    type: 'button',
    textContent: 'Mark done',
    title: 'Mark done: it leaves Needs you, the branch stays (E)',
  });
  doneButton.setAttribute('aria-keyshortcuts', 'E');
  doneButton.addEventListener('click', () => {
    busy.press(doneButton);
    markDone();
  });
  const busy = busyButtons(
    new Map([
      [keepButton, 'Keeping…'],
      [pullButton, 'Opening…'],
      [discardButton, 'Discarding…'],
      [doneButton, 'Marking done…'],
    ]),
  );
  const buttons = [
    openButton,
    keepButton,
    pullButton,
    discardButton,
    doneButton,
  ];
  const element = el(
    'section',
    { className: 'needs-you-card' },
    el('h3', {
      className: 'needs-you-card-title',
      textContent: 'Work ready for review',
    }),
    ...(item.branch
      ? [
          el('p', {
            className: 'needs-you-meta',
            textContent: `On the branch ${item.branch}`,
          }),
        ]
      : []),
    body,
    el('div', { className: 'needs-you-actions' }, ...buttons),
  );
  return {
    element,
    showDetails(details) {
      body.replaceChildren(...detailsNodes(details));
    },
    // Opening the review needs no host answer of its own.
    setEnabled: busy.setEnabled,
  };
}
