import { randomUUID } from 'node:crypto';
import { isInside } from '../projects.ts';

/**
 * How long a Delete waits for main to move its files to the system trash
 * before they show again: the window that asked went away without saying.
 */
export const DELETE_HOLD_MS = 5 * 60_000;
/**
 * How long files main took for the trash stay hidden, so a listing made
 * while the trash works doesn't flash them back.
 */
const TAKEN_HIDE_MS = 60_000;

interface Pending {
  projectId: string;
  paths: string[];
  at: number;
  /** Main took them for the trash. */
  taken: boolean;
}

/**
 * Deletes from shared folders still in their Undo time (#1182). The files
 * stay where they are, only hidden from lists and counts, until main moves
 * them to the system trash (`take`), so the trash's own Put back finds
 * their real place. Nothing here touches the disk, and every entry goes
 * after `DELETE_HOLD_MS`, so the map stays small.
 */
export class PendingDeletes {
  readonly #byToken = new Map<string, Pending>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Hides `paths` of project `projectId`; the token undoes or takes them. */
  add(projectId: string, paths: readonly string[]): string {
    this.#expire();
    const token = randomUUID();
    this.#byToken.set(token, {
      projectId,
      paths: [...paths],
      at: this.#now(),
      taken: false,
    });
    return token;
  }

  /** Shows a Delete's files again; the project, or undefined when too late. */
  undo(token: string): string | undefined {
    this.#expire();
    const pending = this.#byToken.get(token);
    if (!pending || pending.taken) return undefined;
    this.#byToken.delete(token);
    return pending.projectId;
  }

  /** A Delete's files, for the trash; none once undone, taken or expired. */
  take(token: string): { projectId: string; paths: string[] } | undefined {
    this.#expire();
    const pending = this.#byToken.get(token);
    if (!pending || pending.taken) return undefined;
    pending.taken = true;
    pending.at = this.#now();
    return { projectId: pending.projectId, paths: pending.paths };
  }

  /** Shows `paths` again (the trash refused them); the projects they were in. */
  release(paths: readonly string[]): string[] {
    const wanted = new Set(paths);
    const projects = new Set<string>();
    for (const [token, pending] of this.#byToken) {
      const kept = pending.paths.filter((path) => !wanted.has(path));
      if (kept.length === pending.paths.length) continue;
      projects.add(pending.projectId);
      if (kept.length === 0) this.#byToken.delete(token);
      else pending.paths = kept;
    }
    return [...projects];
  }

  /** Whether `path` is, or is inside, a file or folder being deleted. */
  hides(path: string): boolean {
    this.#expire();
    for (const pending of this.#byToken.values())
      if (pending.paths.some((hidden) => isInside(path, hidden))) return true;
    return false;
  }

  /** The paths a project's Deletes hide, for a listing to leave out. */
  hiddenIn(projectId: string): Set<string> {
    this.#expire();
    const paths = new Set<string>();
    for (const pending of this.#byToken.values())
      if (pending.projectId === projectId)
        for (const path of pending.paths) paths.add(path);
    return paths;
  }

  /** Drops Deletes past their time: their files show again. */
  #expire(): void {
    const now = this.#now();
    for (const [token, pending] of this.#byToken) {
      const limit = pending.taken ? TAKEN_HIDE_MS : DELETE_HOLD_MS;
      if (now - pending.at >= limit) this.#byToken.delete(token);
    }
  }
}
