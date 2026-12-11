import { isRunLive, type AgentRun } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';
import { reviewDetails } from './review-details.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface ReviewChanges {
  readonly element: HTMLElement;
  /** Loads the run's changes, unless the ones shown are still current. */
  load(run: AgentRun): void;
  /** Another run is shown: forget the changes. */
  clear(): void;
  /** The view is left: drop a load on its way. */
  cancel(): void;
}

/** A run's changes as loaded from the host: summary, tests and diff. */
export function createReviewChanges(context: RunsContext): ReviewChanges {
  const element = el('div', { className: 'run-review-body' });
  /** Dropped when the shown run or its review changes, with older loads. */
  const loads = latestAnswer();
  /** What the shown changes were loaded for: run, review and last end. */
  let loadedKey = '';

  function failed(error: unknown): void {
    // Loaded again when the run changes or is opened again.
    loadedKey = '';
    element.replaceChildren(
      el('p', {
        className: 'run-error',
        textContent: `The changes could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
      }),
    );
  }

  return {
    element,
    load(run) {
      const reviewable =
        run.review !== 'discarded' &&
        run.status !== 'queued' &&
        !isRunLive(run.status);
      const key = reviewable ? `${run.id}|${run.review}|${run.endedAt}` : '';
      if (key === loadedKey) return;
      loadedKey = key;
      const mine = loads.ask();
      if (!reviewable) {
        element.replaceChildren();
        return;
      }
      element.replaceChildren(
        el('p', { className: 'hint', textContent: 'Loading changes…' }),
      );
      context.api.call('runs.review', { id: run.id }).then(
        (details) => {
          if (!mine.stale() && context.visible)
            element.replaceChildren(...reviewDetails(details));
        },
        (error: unknown) => {
          if (!mine.stale() && context.visible) failed(error);
        },
      );
    },
    clear() {
      loads.drop();
      loadedKey = '';
      element.replaceChildren();
    },
    cancel() {
      loads.drop();
      loadedKey = '';
    },
  };
}
