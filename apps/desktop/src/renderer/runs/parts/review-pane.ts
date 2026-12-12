import { isRunLive, toReview, type AgentRun } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { createComparePane } from './compare-pane.ts';
import { createReviewActions } from './review-actions.ts';
import { reviewCopy } from './review-copy.ts';
import { createReviewChanges } from './review-changes.ts';
import type { RunComments } from './run-comments.ts';

type Side = 'changes' | 'compare' | 'conversation';

export interface ReviewPane {
  /** Switches between the run's changes and its conversation. */
  readonly tabs: HTMLElement;
  readonly element: HTMLElement;
  render(run: AgentRun): void;
  /** Another run is shown: forget this one's side and changes. */
  reset(): void;
  /** The view is left: drop loads on their way. */
  cancel(): void;
  setConnected(): void;
}

interface ReviewPaneOptions {
  context: RunsContext;
  /** What the Conversation side shows; hidden while the changes show. */
  conversation: HTMLElement;
  openUrl?: ((url: string) => void) | undefined;
  /** A run the host sent back after the user settled it. */
  runChanged(run: AgentRun): void;
  /** The shown run's review comments. */
  comments: RunComments;
  /** Sends the review, with what is typed in the reply box. */
  sendReview(): Promise<void>;
}

/**
 * A queued run's changes for review, with Keep branch, Open pull request
 * and Discard, beside its conversation.
 */
export function createReviewPane({
  context,
  conversation,
  openUrl,
  runChanged,
  comments,
  sendReview,
}: ReviewPaneOptions): ReviewPane {
  const changesTab = tabButton('Changes');
  const compareTab = tabButton('Compare');
  const conversationTab = tabButton('Conversation');
  const tabs = el(
    'div',
    { className: 'run-tabs' },
    changesTab,
    compareTab,
    conversationTab,
  );
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Show');
  const state = el('p', { className: 'run-review-state' });
  state.setAttribute('role', 'status');
  const copy = reviewCopy(context, changesTab);
  const actions = createReviewActions({ context, runChanged });
  const changes = createReviewChanges(context, {
    comments,
    send: sendReview,
  });
  const compare = createComparePane({ context, runChanged });
  const element = el(
    'section',
    { className: 'run-review run-scroll' },
    state,
    actions.element,
    copy.element,
    changes.element,
    compare.element,
  );
  element.setAttribute('aria-label', 'Changes');
  element.addEventListener('keydown', changes.moveByKey);
  /** The side shown; undefined until the user picks one. */
  let tab: Side | undefined;
  /** What the state line was drawn for. */
  let stateKey = '';

  function showTab(next: Side): void {
    tab = next;
    const run = context.selected
      ? context.list.get(context.selected)
      : undefined;
    if (run) render(run);
  }
  changesTab.addEventListener('click', () => showTab('changes'));
  compareTab.addEventListener('click', () => showTab('compare'));
  conversationTab.addEventListener('click', () => showTab('conversation'));

  function render(run: AgentRun): void {
    const hasChanges = run.branch !== null && run.review !== null;
    const paired = hasChanges && run.pairedWith !== null;
    tabs.hidden = !hasChanges;
    // The reply box sends them too, so they follow the run on every side.
    comments.show(toReview(run) ? run.id : undefined);
    compareTab.hidden = !paired;
    const side = sideFor(
      context,
      run,
      tab === 'compare' && !paired ? undefined : tab,
    );
    // Once on the changes, stay there when the other run of a pair stops;
    // but not before the view knows that run, so a pair still opens on Compare.
    const known = !run.pairedWith || context.list.get(run.pairedWith);
    if (tab === undefined && side !== 'conversation' && known) tab = side;
    changesTab.setAttribute('aria-pressed', String(side === 'changes'));
    compareTab.setAttribute('aria-pressed', String(side === 'compare'));
    conversationTab.setAttribute(
      'aria-pressed',
      String(side === 'conversation'),
    );
    element.hidden = side === 'conversation';
    conversation.hidden = side !== 'conversation';
    changes.element.hidden = side !== 'changes';
    compare.element.hidden = side !== 'compare';
    if (!hasChanges) {
      copy.load(undefined);
      stateKey = '';
      return;
    }

    actions.element.hidden = !toReview(run) || side !== 'changes';
    actions.render();
    // Only when it changed: the pull request link may have the keyboard.
    const key = `${run.id}|${run.review}|${run.status}|${run.pullRequestUrl}`;
    if (key !== stateKey) {
      stateKey = key;
      copy.load(run);
      state.replaceChildren(...reviewState(run, openUrl));
    }
    if (side === 'changes') changes.load(run);
    if (side === 'compare') compare.render(run);
  }

  return {
    tabs,
    element,
    render,
    reset() {
      copy.load(undefined);
      changes.clear();
      comments.show(undefined);
      compare.clear();
      stateKey = '';
      actions.disarm();
      tab = undefined;
    },
    cancel() {
      copy.load(undefined);
      stateKey = '';
      changes.cancel();
      comments.cancel();
      compare.cancel();
      actions.disarm();
    },
    setConnected() {
      actions.render();
      compare.setConnected();
      copy.reconnect();
    },
  };
}

function tabButton(text: string): HTMLButtonElement {
  return el('button', {
    type: 'button',
    className: 'run-tab',
    textContent: text,
  });
}

/** Where a queued run's work stands, for the line above its changes. */
function reviewState(
  run: AgentRun,
  openUrl: ((url: string) => void) | undefined,
): (Node | string)[] {
  if (run.review === 'discarded')
    return [
      run.where === 'cloud'
        ? `Discarded here. The branch ${run.branch} is still on GitHub: delete it there if you no longer need it.`
        : 'Discarded: its branch and changes are gone.',
    ];
  if (run.review === 'accepted') {
    const url = run.pullRequestUrl;
    if (!url) return [`Accepted: its work is on the branch ${run.branch}.`];
    const link = el('button', {
      type: 'button',
      className: 'run-pr-link',
      textContent: url,
    });
    link.addEventListener('click', () => openUrl?.(url));
    return ['Accepted. Pull request: ', link];
  }
  if (run.status === 'cloud')
    return [
      'Sent back to the cloud session; its next work shows here once it pushes. You can still keep or discard what came back so far.',
    ];
  if (run.status === 'queued' || isRunLive(run.status))
    return ['Sent back. Its changes show here once it stops.'];
  return [
    run.where === 'cloud'
      ? `Back from the cloud for your review, on the branch ${run.branch}.`
      : `Waiting for your review, on the branch ${run.branch}.`,
  ];
}

/**
 * The side shown: the one the user picked, else a run that waits for
 * review opens on its changes, or on Compare once both runs of its pair
 * stopped; never switch the side under the user once they picked one.
 */
function sideFor(
  context: RunsContext,
  run: AgentRun,
  picked: Side | undefined,
): Side {
  if (run.branch === null || run.review === null) return 'conversation';
  if (picked) return picked;
  const other = run.pairedWith ? context.list.get(run.pairedWith) : null;
  if (toReview(run) && other && toReview(other)) return 'compare';
  return toReview(run) || run.review === 'accepted'
    ? 'changes'
    : 'conversation';
}
