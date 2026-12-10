import { isRunLive, type AgentRun } from '@ariadne/contracts';
import { toReview } from '../state/run-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { createReviewActions } from './review-actions.ts';
import { createReviewChanges } from './review-changes.ts';

type Side = 'changes' | 'conversation';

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
}: ReviewPaneOptions): ReviewPane {
  const changesTab = tabButton('Changes');
  const conversationTab = tabButton('Conversation');
  const tabs = el(
    'div',
    { className: 'run-tabs' },
    changesTab,
    conversationTab,
  );
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Show');
  const state = el('p', { className: 'run-review-state' });
  state.setAttribute('role', 'status');
  const actions = createReviewActions({ context, runChanged });
  const changes = createReviewChanges(context);
  const element = el(
    'section',
    { className: 'run-review run-scroll' },
    state,
    actions.element,
    changes.element,
  );
  element.setAttribute('aria-label', 'Changes');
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
  conversationTab.addEventListener('click', () => showTab('conversation'));

  function render(run: AgentRun): void {
    const hasChanges = run.branch !== null && run.review !== null;
    tabs.hidden = !hasChanges;
    // A run that waits for review, or was accepted, opens on its changes;
    // never switch the side under the user once they picked one.
    const side: Side = hasChanges
      ? (tab ??
        (toReview(run) || run.review === 'accepted'
          ? 'changes'
          : 'conversation'))
      : 'conversation';
    changesTab.setAttribute('aria-pressed', String(side === 'changes'));
    conversationTab.setAttribute(
      'aria-pressed',
      String(side === 'conversation'),
    );
    element.hidden = side !== 'changes';
    conversation.hidden = side === 'changes';
    if (!hasChanges) return;

    actions.element.hidden = !toReview(run);
    actions.render();
    // Only when it changed: the pull request link may have the keyboard.
    const key = `${run.id}|${run.review}|${run.status}|${run.pullRequestUrl}`;
    if (key !== stateKey) {
      stateKey = key;
      state.replaceChildren(...reviewState(run, openUrl));
    }
    if (side === 'changes') changes.load(run);
  }

  return {
    tabs,
    element,
    render,
    reset() {
      changes.clear();
      stateKey = '';
      actions.disarm();
      tab = undefined;
    },
    cancel() {
      changes.cancel();
      actions.disarm();
    },
    setConnected: actions.render,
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
    return ['Discarded: its branch and changes are gone.'];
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
  if (run.status === 'queued' || isRunLive(run.status))
    return ['Sent back. Its changes show here once it stops.'];
  return [`Waiting for your review, on the branch ${run.branch}.`];
}
