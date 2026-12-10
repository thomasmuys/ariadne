import { listen, type RendererIpc } from './bridge-ipc.ts';
import type {
  CaptureShortcutState,
  SetCaptureShortcutResult,
} from './capture-shortcut.ts';

/** The quick capture window is done and should hide. */
export const CLOSE_CAPTURE_CHANNEL = 'ariadne:close-capture';
/** An app window opens the quick capture window. */
export const OPEN_CAPTURE_CHANNEL = 'ariadne:open-capture';
/** Main sends `CaptureShortcutState` to windows when the hotkey changes. */
export const CAPTURE_SHORTCUT_CHANNEL = 'ariadne:capture-shortcut';
export const GET_CAPTURE_SHORTCUT_CHANNEL = 'ariadne:get-capture-shortcut';
/** A window picks another quick capture hotkey, or null to turn it off. */
export const SET_CAPTURE_SHORTCUT_CHANNEL = 'ariadne:set-capture-shortcut';

/** The quick capture window and its hotkey. */
export interface CaptureApi {
  /** Hides the quick capture window. Only that window may call it. */
  closeCapture(): void;
  /** Opens the quick capture window from inside the app. */
  openCapture(): void;
  /** The quick capture hotkey and whether Ariadne holds it. */
  getCaptureShortcut(): Promise<CaptureShortcutState>;
  onCaptureShortcut(
    listener: (state: CaptureShortcutState) => void,
  ): () => void;
  /** Switches the hotkey, or turns it off with null; keeps the old one on failure. */
  setCaptureShortcut(
    accelerator: string | null,
  ): Promise<SetCaptureShortcutResult>;
}

export function captureApi(ipc: RendererIpc): CaptureApi {
  return {
    closeCapture: () => ipc.send(CLOSE_CAPTURE_CHANNEL),
    openCapture: () => ipc.send(OPEN_CAPTURE_CHANNEL),
    getCaptureShortcut: () =>
      ipc.invoke(GET_CAPTURE_SHORTCUT_CHANNEL) as Promise<CaptureShortcutState>,
    onCaptureShortcut: (listener) =>
      listen(ipc, CAPTURE_SHORTCUT_CHANNEL, listener),
    setCaptureShortcut: (accelerator) =>
      ipc.invoke(
        SET_CAPTURE_SHORTCUT_CHANNEL,
        accelerator,
      ) as Promise<SetCaptureShortcutResult>,
  };
}
