import { isRunLive, toReview, type AgentRun } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { el, isTextField } from '../../dom.ts';
import { reviewDetails } from './review-details.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { speakerOf } from '../state/run-text.ts';
import { attachLineComments, type LineComments } from './line-comments.ts';
import { createReviewBar } from './review-bar.ts';
import type { RunComments } from './run-comments.ts';

export interface ReviewChanges {
  readonly element: HTMLElement;
  /** Loads the run's changes, unless the ones shown are still current. */
  load(run: AgentRun): void;
  /** Another run is shown: forget the changes. */
  clear(): void;
  /** The view is left: drop a load on its way. */
  cancel(): void;
  /** N and P move between files, wherever the keyboard is in the review. */
  moveByKey(event: KeyboardEvent): void;
}

interface ReviewChangesOptions {
  /** The shown run's review comments. */
  comments: RunComments;
  /** Sends the review, with what is typed in the reply box. */
  send(): Promise<void>;
}

/**
 * A run's changes as loaded from the host: summary, tests and diff, with
 * comments on its lines while it waits for review.
 */
export function createReviewChanges(
  context: RunsContext,
  { comments, send }: ReviewChangesOptions,
): ReviewChanges {
  const body = el('div');
  /** Comments on the diff shown, while the run waits for review. */
  let lines: LineComments | undefined;
  const bar = createReviewBar({
    comments,
    speaker: () => speakerOf(context.list.get(context.selected ?? '')),
    reveal: (id, edit) => lines?.reveal(id, edit),
    shows: (comment) => lines?.shows(comment) ?? false,
    send,
    onError: context.onError,
  });
  bar.element.hidden = true;
  const element = el(
    'div',
    { className: 'run-review-body' },
    bar.element,
    body,
  );
  /** Dropped when the shown run or its review changes, with older loads. */
  const loads = latestAnswer();
  /** What the shown changes were loaded for: run, review and last end. */
  let loadedKey = '';

  comments.onChange(() => {
    lines?.draw();
    if (!bar.element.hidden) bar.render();
  });
  function show(nodes: readonly Node[]): void {
    lines?.dispose();
    lines = undefined;
    comments.watchUnsaved(undefined);
    body.replaceChildren(...nodes);
  }

  function failed(error: unknown): void {
    // Loaded again when the run changes or is opened again.
    loadedKey = '';
    show([
      el('p', {
        className: 'run-error',
        textContent: `The changes could not be loaded: ${error instanceof Error ? error.message : String(error)}`,
      }),
    ]);
  }

  return {
    element,
    load(run) {
      const reviewable =
        run.review !== 'discarded' &&
        run.status !== 'queued' &&
        !isRunLive(run.status);
      const commenting = toReview(run);
      bar.element.hidden = !commenting;
      const key = reviewable
        ? `${run.id}|${run.review}|${run.endedAt}|${commenting}`
        : '';
      if (key === loadedKey) return;
      loadedKey = key;
      const mine = loads.ask();
      if (!reviewable) {
        show([]);
        return;
      }
      show([el('p', { className: 'hint', textContent: 'Loading changes…' })]);
      context.api.call('runs.review', { id: run.id }).then(
        (details) => {
          if (mine.stale() || !context.visible) return;
          const drawn = reviewDetails(details);
          show(drawn.nodes);
          if (commenting) {
            lines = attachLineComments({
              files: drawn.files,
              comments,
              onError: context.onError,
            });
            lines.draw();
            comments.watchUnsaved(lines.unsaved);
            bar.render();
          }
        },
        (error: unknown) => {
          if (!mine.stale() && context.visible) failed(error);
        },
      );
    },
    clear() {
      loads.drop();
      loadedKey = '';
      show([]);
      bar.element.hidden = true;
    },
    cancel() {
      loads.drop();
      loadedKey = '';
      // Drawn again when the view shows the run again.
      show([]);
    },
    moveByKey(event) {
      // Only while the changes show, not Compare or the conversation.
      if (element.hidden) return;
      if (!lines || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTextField(event.target as Element)) return;
      const step = event.key === 'n' ? 1 : event.key === 'p' ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      lines.moveFile(step);
    },
  };
}
