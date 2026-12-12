import {
  MAX_NEEDS_YOU_KEYS,
  type NeedsYouItem,
  type NeedsYouOrder,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { waitingNow } from './rows.ts';

export interface WaitingList {
  /** Whether a list has arrived from the host yet. */
  readonly loaded: boolean;
  /** Why the last load failed, until one succeeds. */
  readonly error: string | undefined;
  /** What waits now: the host's list without snoozed items and those left here. */
  shown(now: Date): NeedsYouItem[];
  /** Asks the host for the list; `then` runs once a current answer is in. */
  load(order: NeedsYouOrder, then: () => void): void;
  /** Drops answers on their way: the view closed. */
  drop(): void;
  /** Takes items out at once: they were answered or done here. */
  leave(keys: readonly string[]): void;
  /** Shows items taken out here again: Done was undone. */
  restore(keys: readonly string[]): void;
  /** Marks `items` read (up to `MAX_NEEDS_YOU_KEYS`). */
  markAllRead(items: readonly NeedsYouItem[]): void;
  /** Marks a shown item unread when read, or read; false if not shown. */
  toggleRead(key: string, now: Date): boolean;
  /** Marks items read or unread here and on the host. */
  markRead(keys: readonly string[], read: boolean): void;
}

export interface WaitingListOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Whether the view still wants answers. */
  isOpen(): boolean;
  onError(error: unknown): void;
}

/**
 * The list Needs you shows and the user's changes laid over it: items
 * answered here stay out until the host's list no longer has them, and a
 * read mark shows at once. Every write drops loads already on their way, so
 * an older list never undoes it; the host's change event loads again.
 */
export function createWaitingList({
  api,
  isOpen,
  onError,
}: WaitingListOptions): WaitingList {
  let items: NeedsYouItem[] | undefined;
  let error: string | undefined;
  const gone = new Set<string>();
  const loads = latestAnswer(isOpen);

  return {
    get loaded() {
      return items !== undefined;
    },
    get error() {
      return error;
    },
    shown(now) {
      return waitingNow(items ?? [], now).filter((item) => !gone.has(item.key));
    },
    load(order, then) {
      const asked = loads.ask();
      api.call('needsYou.list', { order }).then(
        (answer) => {
          if (asked.stale()) return;
          error = undefined;
          items = answer.items;
          const listed = new Set(answer.items.map((item) => item.key));
          for (const key of gone) if (!listed.has(key)) gone.delete(key);
          then();
        },
        (failure: unknown) => {
          if (asked.stale()) return;
          error = failure instanceof Error ? failure.message : String(failure);
          then();
        },
      );
    },
    drop() {
      loads.drop();
    },
    leave(keys) {
      for (const key of keys) gone.add(key);
      loads.drop();
    },
    restore(keys) {
      for (const key of keys) gone.delete(key);
      loads.drop();
    },
    toggleRead(key, now) {
      const item = this.shown(now).find((shown) => shown.key === key);
      if (!item) return false;
      this.markRead([key], !item.read);
      return true;
    },
    markAllRead(shown) {
      const keys = shown.filter((item) => !item.read).map((item) => item.key);
      this.markRead(keys.slice(0, MAX_NEEDS_YOU_KEYS), true);
    },
    markRead(keys, read) {
      const wanted = new Set(keys);
      const changing = new Set(
        (items ?? [])
          .filter((item) => wanted.has(item.key) && item.read !== read)
          .map((item) => item.key),
      );
      if (changing.size === 0) return;
      loads.drop();
      items = items?.map((item) =>
        changing.has(item.key) ? { ...item, read } : item,
      );
      api
        .call('needsYou.markRead', { keys: [...changing], read })
        .catch(onError);
    },
  };
}
