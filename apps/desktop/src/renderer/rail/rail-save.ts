import type { Project } from '@ariadne/contracts';
import type { LatestAnswer } from '../latest-answer.ts';

export interface RailSaveOptions {
  /** Every project now, archived ones too, and a way to show others. */
  get(): Project[];
  set(list: Project[]): void;
  /** Loads the whole list from the host (and shows it). */
  load(): Promise<void>;
  /** Changes to the projects list and its loads: the newest one wins. */
  lists: LatestAnswer;
}

/**
 * Saves a change made in the rail (a pin, a move): shows `list` at once,
 * then loads the host's list once `save` is done. A failed save shows the
 * projects as they were, unless a newer change landed meanwhile; then that
 * one's answer is the one to keep.
 */
export async function saveFromRail(
  options: RailSaveOptions,
  list: Project[],
  save: () => Promise<unknown>,
): Promise<void> {
  const before = options.get();
  const asked = options.lists.ask();
  options.set(list);
  try {
    await save();
  } catch (error) {
    if (!asked.stale()) options.set(before);
    throw error;
  }
  if (!asked.stale()) await options.load();
}
