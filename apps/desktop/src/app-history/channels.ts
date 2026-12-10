import { listen, type RendererIpc } from '../bridge-ipc.ts';

/**
 * Main asks a window to step back or forward through the places it showed:
 * the mouse's back or forward button was pressed, or the Browser's back key
 * found no page left that way in its tab.
 */
export const HISTORY_STEP_CHANNEL = 'ariadne:history-step';

/** Which way to step through the places a window showed. */
export type HistoryStep = 'back' | 'forward';

/**
 * The step an Electron `app-command` means: the mouse's back and forward
 * buttons (and the keyboard's browser keys) on Windows and Linux.
 */
export function historyStepOf(command: string): HistoryStep | undefined {
  if (command === 'browser-backward') return 'back';
  if (command === 'browser-forward') return 'forward';
  return undefined;
}

/** A window's part: hearing the steps main asks for. */
export interface AppHistoryApi {
  onHistoryStep(listener: (step: HistoryStep) => void): () => void;
}

export function appHistoryApi(ipc: RendererIpc): AppHistoryApi {
  return {
    onHistoryStep: (listener) =>
      listen<HistoryStep>(ipc, HISTORY_STEP_CHANNEL, listener),
  };
}
