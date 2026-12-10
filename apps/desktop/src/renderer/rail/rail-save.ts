import type { Project } from '@ariadne/contracts';

export interface RailSaveOptions {
  /** The projects shown now, and a way to show others. */
  get(): Project[];
  set(list: Project[]): void;
  /** Loads the whole list from the host (and shows it). */
  load(): Promise<void>;
  /**
   * Starts a change to the projects list and returns its number; `latest`
   * is the number of the newest one, a load included.
   */
  next(): number;
  latest(): number;
}

/**
 * Saves a change made in the rail (a pin, a move): shows `list` at once,
 * then loads the host's list once `save` is done. A failed save shows the
 * projects as they were, unless a newer change landed meanwhile; then that
 * one's answer is the one to keep (AGENTS.md, Stale answers).
 */
export async function saveFromRail(
  options: RailSaveOptions,
  list: Project[],
  save: () => Promise<unknown>,
): Promise<void> {
  const before = options.get();
  const sequence = options.next();
  options.set(list);
  try {
    await save();
  } catch (error) {
    if (sequence === options.latest()) options.set(before);
    throw error;
  }
  if (sequence === options.latest()) await options.load();
}
