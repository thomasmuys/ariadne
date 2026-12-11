import type { AgentRun } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';

/** How long Discard waits for its second click. */
const DISCARD_ARM_MS = 5_000;

type Conclusion = 'keep' | 'pull' | 'discard';

export interface ReviewActions {
  readonly element: HTMLElement;
  /** Enables the buttons unless a run is being settled or the host is away. */
  render(): void;
  /** Takes back a first click on Discard. */
  disarm(): void;
}

interface ReviewActionsOptions {
  context: RunsContext;
  /** The run the host sent back once settled. */
  runChanged(run: AgentRun): void;
}

/** Keep branch, Open pull request and Discard, for the run shown. */
export function createReviewActions({
  context,
  runChanged,
}: ReviewActionsOptions): ReviewActions {
  const keepButton = el('button', {
    type: 'button',
    className: 'run-keep primary',
    textContent: 'Keep branch',
  });
  const pullButton = el('button', {
    type: 'button',
    textContent: 'Open pull request',
  });
  const discardButton = el('button', {
    type: 'button',
    className: 'run-discard danger',
    textContent: 'Discard',
  });
  const element = el(
    'div',
    { className: 'run-review-actions' },
    keepButton,
    pullButton,
    discardButton,
    el('span', {
      className: 'hint',
      textContent: 'Or send it back: tell Claude what to change below.',
    }),
  );
  /** The run being accepted or discarded, if any. */
  let settling: string | undefined;
  let discardArmed: ReturnType<typeof setTimeout> | undefined;

  function disarm(): void {
    if (discardArmed !== undefined) clearTimeout(discardArmed);
    discardArmed = undefined;
    discardButton.textContent = 'Discard';
  }

  function render(): void {
    const busy = settling !== undefined || !context.connected;
    keepButton.disabled = busy;
    pullButton.disabled = busy;
    discardButton.disabled = busy;
  }

  async function conclude(how: Conclusion): Promise<void> {
    const id = context.selected;
    if (!id || settling !== undefined || !context.connected) return;
    settling = id;
    render();
    try {
      const run =
        how === 'discard'
          ? await context.api.call('runs.discard', { id })
          : await context.api.call('runs.accept', {
              id,
              pullRequest: how === 'pull',
            });
      runChanged(run);
      context.onNotice(
        how === 'discard'
          ? run.where === 'cloud'
            ? 'Discarded the copy here. The branch stays on GitHub.'
            : 'Discarded the run’s branch.'
          : how === 'pull'
            ? 'Opened a pull request.'
            : `Kept the branch ${run.branch ?? ''}.`,
      );
    } finally {
      settling = undefined;
      render();
    }
  }

  keepButton.addEventListener('click', () => {
    void conclude('keep').catch(context.onError);
  });
  pullButton.addEventListener('click', () => {
    void conclude('pull').catch(context.onError);
  });
  discardButton.addEventListener('click', () => {
    // Throwing work away takes a second click.
    if (discardArmed === undefined) {
      discardButton.textContent = 'Click again to discard';
      discardArmed = setTimeout(disarm, DISCARD_ARM_MS);
      return;
    }
    disarm();
    void conclude('discard').catch(context.onError);
  });

  return { element, render, disarm };
}
