import { listen, type RendererIpc } from './bridge-ipc.ts';
import type { UpdateState } from './update-state.ts';

/** Main sends `UpdateState` to windows; undefined state means no updates here. */
export const UPDATE_STATE_CHANNEL = 'ariadne:update-state';
export const GET_UPDATE_STATE_CHANNEL = 'ariadne:get-update-state';
/** A window asks to check for updates (`'check'`) or to update now (`'update'`). */
export const UPDATE_ACTION_CHANNEL = 'ariadne:update-action';
/** A window stores the GitHub token for updates. */
export const UPDATE_TOKEN_CHANNEL = 'ariadne:update-token';

export interface UpdateApi {
  /** The update flow's state, or undefined where this build cannot update. */
  getUpdateState(): Promise<UpdateState | undefined>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** Checks for a newer build now. */
  checkForUpdates(): Promise<void>;
  /** Downloads and installs the available build, then restarts. */
  updateNow(): Promise<void>;
  /** Stores the GitHub token updates need; rejects one that is not valid. */
  setUpdateToken(token: string): Promise<void>;
}

export function updateApi(ipc: RendererIpc): UpdateApi {
  return {
    getUpdateState: () =>
      ipc.invoke(GET_UPDATE_STATE_CHANNEL) as Promise<UpdateState | undefined>,
    onUpdateState: (listener) => listen(ipc, UPDATE_STATE_CHANNEL, listener),
    checkForUpdates: () =>
      ipc.invoke(UPDATE_ACTION_CHANNEL, 'check') as Promise<void>,
    updateNow: () =>
      ipc.invoke(UPDATE_ACTION_CHANNEL, 'update') as Promise<void>,
    setUpdateToken: (token) =>
      ipc.invoke(UPDATE_TOKEN_CHANNEL, token) as Promise<void>,
  };
}
