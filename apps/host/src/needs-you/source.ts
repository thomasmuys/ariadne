import type { NeedsYouAnswer, NeedsYouDraft } from '@ariadne/contracts';

/**
 * Something that can wait on the user: agent runs today; plans, sign-ins,
 * schedules and pull requests as later parts of epic #898 add them. A source
 * owns its items: it lists them, says when they change, and takes answers
 * through the same code as answering where they come from. Needs you keeps
 * only the user's own state of them.
 */
export interface NeedsYouSource {
  /** Every item that waits on the user at `now`. */
  list(now: Date): NeedsYouDraft[];
  /** The item named `key`, if it is this source's and still waits. */
  find(key: string, now: Date): NeedsYouDraft | undefined;
  /**
   * What an item belongs to (`run:<id>`): a change reports all of a scope's
   * items at once, so the ones missing have left.
   */
  scopeOf(item: NeedsYouDraft): string;
  /** Calls `listener` with a scope that may have changed and its items now. */
  onChange(listener: (scope: string, items: NeedsYouDraft[]) => void): void;
  /** Answers `item`. False when it no longer waited. */
  answer(item: NeedsYouDraft, answer: NeedsYouAnswer): boolean;
  /** Stops its timers. */
  close(): void;
}
