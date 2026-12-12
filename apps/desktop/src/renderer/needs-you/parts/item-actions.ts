import {
  needsAnswer,
  type NeedsYouAnswer,
  type NeedsYouItem,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import type { ShowNotice } from '../../notice.ts';
import { plural } from '../../plural.ts';
import type { Conclusion } from './review-card.ts';

export interface ItemActions {
  /** Whether an answer is on its way: the pane waits for it. */
  readonly busy: boolean;
  answer(item: NeedsYouItem, answer: NeedsYouAnswer): void;
  /**
   * Marks items done, with Undo; permission prompts among them are left,
   * since only an answer settles one.
   */
  markDone(items: readonly NeedsYouItem[]): void;
  conclude(item: NeedsYouItem, how: Conclusion): void;
}

export interface ItemActionsOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** An answer went out or came back: `busy` changed. */
  changed(): void;
  /** The host has it: the items leave the list. */
  left(keys: readonly string[]): void;
  /** Undo brought items back: they show again. */
  back(keys: readonly string[]): void;
  /** It no longer waited: the list loads again. */
  stale(): void;
  showNotice: ShowNotice;
  onError(error: unknown): void;
}

/** Words for a review's settling, as Agent runs says them. */
const SETTLED: Record<Conclusion, string> = {
  keep: 'Kept the branch.',
  pull: 'Opened a pull request.',
  discard: 'Discarded the run’s branch.',
};

/**
 * What the user does to an item from Needs you, through the same host code
 * as doing it in the run: answer a permission prompt, mark an item done, or
 * keep, open a pull request for or discard a run's work. One at a time: the
 * pane waits while one is on its way.
 */
export function createItemActions(options: ItemActionsOptions): ItemActions {
  const { api } = options;
  let busy = false;
  const setBusy = (value: boolean) => {
    busy = value;
    options.changed();
  };

  function act(
    keys: readonly string[],
    work: Promise<boolean>,
    already?: string,
  ): void {
    setBusy(true);
    work
      .then((left) => {
        setBusy(false);
        if (left) options.left(keys);
        else {
          if (already) options.showNotice(already);
          options.stale();
        }
      })
      .catch((error: unknown) => {
        setBusy(false);
        options.onError(error);
      });
  }

  /** Says what was marked done, and offers to bring it back. */
  function doneNotice(keys: readonly string[], asking: number) {
    const done = keys.length;
    const words =
      done === 1 ? 'Marked done.' : `Marked ${plural(done, 'item')} done.`;
    const left =
      asking === 0
        ? ''
        : ` ${plural(asking, 'permission prompt')} still ${asking === 1 ? 'waits' : 'wait'} for your answer.`;
    options.showNotice(words + left, {
      label: 'Undo',
      name: 'Undo marking done',
      run: () => {
        api
          .call('needsYou.undone', { keys: [...keys] })
          .then(({ undone }) => {
            if (undone === 0)
              options.showNotice('Nothing to bring back: it no longer waits.');
            options.back(keys);
          })
          .catch(options.onError);
      },
    });
  }

  return {
    get busy() {
      return busy;
    },
    answer(item, reply) {
      act(
        [item.key],
        api
          .call('needsYou.answer', { key: item.key, answer: reply })
          .then(({ answered }) => answered),
        'That was already answered.',
      );
    },
    markDone(items) {
      const keys = items
        .filter((item) => !needsAnswer(item.kind))
        .map((item) => item.key);
      const asking = items.length - keys.length;
      if (keys.length === 0) {
        options.showNotice(
          'Permission prompts wait for your answer: allow or deny each one.',
        );
        return;
      }
      act(
        keys,
        api.call('needsYou.done', { keys }).then((answer) => {
          if (answer.done > 0) doneNotice(answer.keys, asking);
          return answer.done > 0;
        }),
        'That no longer waited on you.',
      );
    },
    conclude(item, how) {
      const id = item.runId;
      if (id === null) return;
      const work =
        how === 'discard'
          ? api.call('runs.discard', { id })
          : api.call('runs.accept', { id, pullRequest: how === 'pull' });
      act(
        [item.key],
        work.then(() => {
          options.showNotice(SETTLED[how]);
          return true;
        }),
      );
    },
  };
}
