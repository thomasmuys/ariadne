import { listen, type RendererIpc } from '../bridge-ipc.ts';

/** Main asks a window to open a run, after a click on its notification. */
export const OPEN_RUN_CHANNEL = 'ariadne:open-run';
/** Main tells windows that notifications were turned on or off. */
export const RUN_NOTICES_CHANNEL = 'ariadne:run-notices';
export const GET_RUN_NOTICES_CHANNEL = 'ariadne:get-run-notices';
export const SET_RUN_NOTICES_CHANNEL = 'ariadne:set-run-notices';
/** A window showed a run (`RunSeen`); main closes its notification. */
export const RUN_SEEN_CHANNEL = 'ariadne:run-seen';

/**
 * A run the user looked at. What it asks is marked read in the host (Needs
 * you); its notification has done its job.
 */
export interface RunSeen {
  runId: string;
}

/** Desktop notifications when an agent run needs the user or finishes. */
export interface RunNoticesApi {
  /** Whether notifications are on. */
  getRunNotices(): Promise<boolean>;
  setRunNotices(enabled: boolean): Promise<void>;
  onRunNotices(listener: (enabled: boolean) => void): () => void;
  /** The user clicked a run's notification: show that run. */
  onOpenRun(listener: (runId: string) => void): () => void;
  /** This window showed a run. */
  sendRunSeen(seen: RunSeen): void;
}

export function runNoticesApi(ipc: RendererIpc): RunNoticesApi {
  return {
    getRunNotices: () =>
      ipc.invoke(GET_RUN_NOTICES_CHANNEL) as Promise<boolean>,
    setRunNotices: (enabled) =>
      ipc.invoke(SET_RUN_NOTICES_CHANNEL, enabled) as Promise<void>,
    onRunNotices: (listener) => listen(ipc, RUN_NOTICES_CHANNEL, listener),
    onOpenRun: (listener) => listen(ipc, OPEN_RUN_CHANNEL, listener),
    sendRunSeen: (seen) => ipc.send(RUN_SEEN_CHANNEL, seen),
  };
}
