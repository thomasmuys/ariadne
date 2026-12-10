import { readState, type TipState } from './coach.ts';

/** The storage key; other windows' changes arrive as `storage` events for it. */
export const TIPS_KEY = 'ariadne:tips';

/** The coach's state in the window's storage, read fresh on every change. */
export interface TipStore {
  read(): TipState;
  /** Applies `change` to the stored state, saves it and returns it. */
  update(change: (state: TipState) => TipState): TipState;
}

/**
 * Every window shares the storage, so each change reads it again first:
 * two windows never undo each other's counts.
 */
export function createTipStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): TipStore {
  const read = (): TipState => {
    try {
      return readState(JSON.parse(storage.getItem(TIPS_KEY) ?? 'null'));
    } catch {
      // A damaged entry only loses what tips knew; they start over.
      return readState(null);
    }
  };
  return {
    read,
    update(change) {
      const next = change(read());
      try {
        storage.setItem(TIPS_KEY, JSON.stringify(next));
      } catch {
        // Full storage: tips work for this session and forget at restart.
      }
      return next;
    },
  };
}
