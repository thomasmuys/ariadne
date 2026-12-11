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
  /** For tests: the waits between tries, and how to wait. */
  delaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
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
 * sidebar stays empty until the next reconnect. Once the connection ends,
 * nothing of its loads runs any more: the next connection loads anew. At
 * most one error is shown per connection.
 */
export function createConnectLoads(steps: ConnectLoadSteps): ConnectLoads {
  /** The connection the loads are for; undefined while disconnected. */
  let current: object | undefined;
  return {
    connected(reconnected) {
      const connection = {};
      current = connection;
      const wanted = () => current === connection;
      let errorShown = false;
      const showError = (error: unknown) => {
        if (!wanted() || errorShown) return;
        errorShown = true;
        steps.showError(error);
      };
      const load = (work: () => Promise<unknown>) =>
        retryWhileWanted(work, {
          wanted,
          onError: showError,
          ...(steps.delaysMs ? { delaysMs: steps.delaysMs } : {}),
          ...(steps.wait ? { wait: steps.wait } : {}),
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
        .then(() => (wanted() && reconnected ? steps.catchUp() : undefined))
        .then(() => (wanted() ? steps.refreshShown() : undefined))
        .catch(showError);
    },
    disconnected() {
      current = undefined;
    },
  };
}

/**
 * How long to wait before each new try of a load that failed. A call that
 * gets no answer takes 10 s to fail, so the last try ends about a minute in.
 */
const RETRY_DELAYS_MS: readonly number[] = [1000, 3000, 10_000];

interface RetryOptions {
  /** False once the load is no longer wanted (the connection it was for ended). */
  wanted: () => boolean;
  /** Hears the error once every try has failed. */
  onError: (error: unknown) => void;
  delaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}

/**
 * Runs `load` while it is wanted, and again after each failure, a little
 * later each time. A load made on connect otherwise stays failed until the
 * next reconnect: the first launch of an update held the app's main process
 * for half a minute, every call timed out, and the sidebar showed no
 * projects or pages until a restart. Never rejects: the last error goes to
 * `onError`, and a load no longer wanted ends quietly without running.
 */
export async function retryWhileWanted(
  load: () => Promise<unknown>,
  {
    wanted,
    onError,
    delaysMs = RETRY_DELAYS_MS,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: RetryOptions,
): Promise<void> {
  for (let tried = 0; wanted(); tried += 1) {
    try {
      await load();
      return;
    } catch (error) {
      if (!wanted()) return;
      const delay = delaysMs[tried];
      if (delay === undefined) {
        onError(error);
        return;
      }
      console.warn('[host] a load failed; trying again', error);
      await wait(delay);
    }
  }
}
