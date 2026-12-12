import { watch, type FSWatcher } from 'node:fs';

/** How long changes settle before windows hear of them: a copy writes many times. */
const SETTLE_MS = 300;

interface Watched<C> {
  path: string;
  watcher: FSWatcher | undefined;
  /** How many windows of each client show the list: one client serves every window of the app. */
  clients: Map<C, number>;
  timer: NodeJS.Timeout | undefined;
}

/**
 * Watches each shared folder some window shows (#1182), so changes made
 * outside Ariadne (another app, an agent) show without reopening the list.
 * One watcher per project while any window wants it, closed with the last
 * one or when its client leaves, so watchers never pile up.
 */
export class SharedWatch<C> {
  readonly #byProject = new Map<string, Watched<C>>();
  readonly #changed: (projectId: string) => void;
  readonly #settleMs: number;

  constructor(options: {
    /** The folder settled after changes. */
    changed: (projectId: string) => void;
    settleMs?: number;
  }) {
    this.#changed = options.changed;
    this.#settleMs = options.settleMs ?? SETTLE_MS;
  }

  /**
   * `client` shows project `projectId`'s shared folder at `path` (null for
   * none). A folder that changed since is watched afresh.
   */
  start(projectId: string, client: C, path: string | null): void {
    const old = this.#byProject.get(projectId);
    const clients = old?.clients ?? new Map<C, number>();
    if (old && old.path !== path) this.#close(projectId, old);
    if (path === null) return;
    clients.set(client, (clients.get(client) ?? 0) + 1);
    if (old?.path === path) return;
    const watched: Watched<C> = {
      path,
      watcher: undefined,
      clients,
      timer: undefined,
    };
    watched.watcher = this.#watch(projectId, watched);
    this.#byProject.set(projectId, watched);
  }

  /** `client` no longer shows the project's list. */
  stop(projectId: string, client: C): void {
    const watched = this.#byProject.get(projectId);
    const count = watched?.clients.get(client);
    if (!watched || count === undefined) return;
    if (count > 1) watched.clients.set(client, count - 1);
    else watched.clients.delete(client);
    if (watched.clients.size === 0) this.#close(projectId, watched);
  }

  /** `client` went away: none of its windows shows anything. */
  leave(client: C): void {
    for (const [projectId, watched] of [...this.#byProject]) {
      watched.clients.delete(client);
      if (watched.clients.size === 0) this.#close(projectId, watched);
    }
  }

  /**
   * Tells the windows of a project soon, as a change would; false when no
   * window shows its list.
   */
  touch(projectId: string): boolean {
    const watched = this.#byProject.get(projectId);
    if (watched) this.#settle(projectId, watched);
    return watched !== undefined;
  }

  close(): void {
    for (const [projectId, watched] of this.#byProject)
      this.#close(projectId, watched);
  }

  #watch(projectId: string, watched: Watched<C>): FSWatcher | undefined {
    try {
      const watcher = watch(watched.path, { recursive: true }, () =>
        this.#settle(projectId, watched),
      );
      // A folder deleted or unplugged while watched: the list says so on
      // its next load, so the error needs no more than ending the watch.
      watcher.on('error', () => {
        watcher.close();
        watched.watcher = undefined;
      });
      return watcher;
    } catch {
      // Watching is a help, not a need: a folder that can't be watched
      // still lists, and Ariadne's own changes still tell the windows.
      return undefined;
    }
  }

  #settle(projectId: string, watched: Watched<C>): void {
    clearTimeout(watched.timer);
    watched.timer = setTimeout(() => {
      watched.timer = undefined;
      this.#changed(projectId);
    }, this.#settleMs);
  }

  #close(projectId: string, watched: Watched<C>): void {
    clearTimeout(watched.timer);
    watched.watcher?.close();
    this.#byProject.delete(projectId);
  }
}
