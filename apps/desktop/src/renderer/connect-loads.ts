import { retryWhileWanted } from './follow-host.ts';

export interface ConnectLoadSteps {
  /** Saves edits made while the host was away. */
  saveAll(): Promise<unknown>;
  /** Which pages show depends on the projects there are: loaded first. */
  loadProjects(): Promise<unknown>;
  loadPages(): Promise<unknown>;
  loadShortcuts(): Promise<unknown>;
  /** After the pages: a big task list would hold the page tree back (#706). */
  loadTasks(): Promise<unknown>;
  /** After a reconnect: merges in what changed on the host while away. */
  catchUp(): Promise<unknown>;
  /** Last, on every connect. */
  refreshShown(): Promise<unknown>;
  showError(error: unknown): void;
  /** For tests: the waits between tries. */
  delaysMs?: readonly number[];
}

export interface ConnectLoads {
  /** The host connected: `reconnected` after a connection before. */
  connected(reconnected: boolean): void;
  /** The connection ended: its loads stop trying again. */
  disconnected(): void;
}

/**
 * What the main window loads each time the host connects: projects, pages,
 * shortcuts and tasks, then what changed while away. A load that fails
 * while that connection lasts is tried again (`retryWhileWanted`), or the
 * sidebar stays empty until the next reconnect; one that is still failing
 * when the connection ends stops, and the next connection loads anew.
 */
export function createConnectLoads(steps: ConnectLoadSteps): ConnectLoads {
  /** The connection the loads are for; undefined while disconnected. */
  let current: object | undefined;
  return {
    connected(reconnected) {
      const connection = {};
      current = connection;
      const load = (work: () => Promise<unknown>) =>
        retryWhileWanted(work, {
          wanted: () => current === connection,
          onError: steps.showError,
          ...(steps.delaysMs ? { delaysMs: steps.delaysMs } : {}),
        });
      const pagesShown = steps
        .saveAll()
        .then(() => load(steps.loadProjects))
        .then(() =>
          Promise.all([load(steps.loadPages), load(steps.loadShortcuts)]),
        );
      // Chips and Home say loading until the tasks land.
      const tasksLoaded = pagesShown
        .catch(() => undefined)
        .then(() => load(steps.loadTasks));
      void Promise.all([pagesShown, tasksLoaded])
        .then(() => (reconnected ? steps.catchUp() : undefined))
        .then(() => steps.refreshShown())
        .catch(steps.showError);
    },
    disconnected() {
      current = undefined;
    },
  };
}
