import { listen, type RendererIpc } from '../bridge-ipc.ts';
import type { PauseChoice, PauseState } from './pause-rules.ts';

/** A window asks whether notifications are paused (`PauseState`). */
export const GET_NOTICE_PAUSE_CHANNEL = 'ariadne:get-notice-pause';
/** A window pauses notifications (a `PauseChoice`) or resumes them (`'resume'`). */
export const SET_NOTICE_PAUSE_CHANNEL = 'ariadne:set-notice-pause';
/** Main tells every window the pause changed (`PauseState`). */
export const NOTICE_PAUSE_CHANNEL = 'ariadne:notice-pause';

/** Pause notifications, which main keeps and applies to every notification. */
export interface NoticePauseApi {
  getNoticePause(): Promise<PauseState>;
  setNoticePause(choice: PauseChoice | 'resume'): Promise<void>;
  onNoticePause(listener: (state: PauseState) => void): () => void;
}

export function noticePauseApi(ipc: RendererIpc): NoticePauseApi {
  return {
    getNoticePause: () =>
      ipc.invoke(GET_NOTICE_PAUSE_CHANNEL) as Promise<PauseState>,
    setNoticePause: (choice) =>
      ipc.invoke(SET_NOTICE_PAUSE_CHANNEL, choice) as Promise<void>,
    onNoticePause: (listener) => listen(ipc, NOTICE_PAUSE_CHANNEL, listener),
  };
}
