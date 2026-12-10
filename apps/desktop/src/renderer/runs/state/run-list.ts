import type { AgentRun } from '@ariadne/contracts';

/**
 * Runs known to the view, by id. A fetched list and pushed changes can land
 * in any order: the copy updated last wins, so an older list never undoes a
 * newer change.
 */
export class RunList {
  readonly #byId = new Map<string, AgentRun>();

  /** Takes a run if it is newer than the copy held. True when it changed. */
  put(run: AgentRun): boolean {
    const known = this.#byId.get(run.id);
    if (known && known.updatedAt > run.updatedAt) return false;
    if (known && JSON.stringify(known) === JSON.stringify(run)) return false;
    this.#byId.set(run.id, run);
    return true;
  }

  get(id: string): AgentRun | undefined {
    return this.#byId.get(id);
  }

  /** The runs of one project, or of all, newest first. */
  shown(projectId: string | undefined): AgentRun[] {
    return [...this.#byId.values()]
      .filter((run) => projectId === undefined || run.projectId === projectId)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
      );
  }
}
