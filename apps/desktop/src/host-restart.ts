import type { HostConnectionState } from './host-client.ts';

/** The part of `HostClient` that tells when the host changes. */
export interface HostStates {
  readonly state: HostConnectionState;
  onState(listener: (state: HostConnectionState) => void): () => void;
}

/**
 * Resolves once the client is connected to a host other than the one it is
 * connected to now (a later `startedAt`), or after `timeoutMs` at most. Call
 * before the client has seen the new host, such as right after asking the
 * host to restart.
 */
export function whenHostRestarted(
  client: HostStates,
  timeoutMs: number,
): Promise<void> {
  const before =
    client.state.status === 'connected'
      ? client.state.health.startedAt
      : undefined;
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const stop = client.onState((state) => {
      if (state.status === 'connected' && state.health.startedAt !== before) {
        done();
      }
    });
  });
}

/** What a restore needs from main: the windows and the host connection. */
export interface RestoreSteps {
  /** Asks every window to save pending edits; false when some could not. */
  flushAll(): Promise<boolean>;
  /** Asks the host to stage the backup and restart on it. */
  restore(name: string): Promise<unknown>;
  /** Resolves once the client is connected to the restarted host. */
  whenRestarted(): Promise<void>;
  reloadAll(): void;
}

/**
 * Restores the backup `name` under every window. Edits still on their way
 * would end up with the data being set aside, so it refuses while a window
 * cannot save. Windows reload at once, so none keeps an old page to send back
 * after the restart, and again once the host runs on the backup, so every
 * window shows it, whatever it loaded in between.
 */
export async function restoreAndReload(
  name: string,
  steps: RestoreSteps,
): Promise<void> {
  if (!(await steps.flushAll())) {
    throw new Error(
      'Some edits could not be saved yet. Try the restore again in a moment.',
    );
  }
  await steps.restore(name);
  // Set up before the reload, while the client still knows the old host.
  const restarted = steps.whenRestarted();
  steps.reloadAll();
  await restarted;
  steps.reloadAll();
}
