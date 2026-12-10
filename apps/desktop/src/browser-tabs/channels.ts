import { listen, type RendererIpc } from '../bridge-ipc.ts';
import type {
  BrowserAction,
  BrowserState,
  ClipRequest,
  PageClip,
} from './browser-state.ts';

/** A window asks for its web tabs' `BrowserState`; main pushes changes on STATE. */
export const GET_BROWSER_STATE_CHANNEL = 'ariadne:get-browser-state';
export const BROWSER_STATE_CHANNEL = 'ariadne:browser-state';
/** A window sends a `BrowserAction` to its tabs. */
export const BROWSER_ACTION_CHANNEL = 'ariadne:browser-action';
/** Main asks a window to put the cursor in its address bar (Ctrl+L, Ctrl+T). */
export const BROWSER_FOCUS_ADDRESS_CHANNEL = 'ariadne:browser-focus-address';
/** A window reads a clip (`ClipRequest`) from one of its tabs' pages. */
export const BROWSER_CLIP_CHANNEL = 'ariadne:browser-clip';

/** A window's web tabs. */
export interface BrowserApi {
  /** This window's web tabs. */
  getBrowserState(): Promise<BrowserState>;
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** Opens, closes, steers or places this window's web tabs. */
  browserAction(action: BrowserAction): Promise<void>;
  /** Called when a key pressed in a web page asks for the address bar. */
  onBrowserFocusAddress(listener: () => void): () => void;
  /** Reads the text selected in a tab's page, or its article, to clip it. */
  readClip(request: ClipRequest): Promise<PageClip>;
}

export function browserApi(ipc: RendererIpc): BrowserApi {
  return {
    getBrowserState: () =>
      ipc.invoke(GET_BROWSER_STATE_CHANNEL) as Promise<BrowserState>,
    onBrowserState: (listener) => listen(ipc, BROWSER_STATE_CHANNEL, listener),
    browserAction: (action) =>
      ipc.invoke(BROWSER_ACTION_CHANNEL, action) as Promise<void>,
    onBrowserFocusAddress: (listener) =>
      listen(ipc, BROWSER_FOCUS_ADDRESS_CHANNEL, () => listener()),
    readClip: (request) =>
      ipc.invoke(BROWSER_CLIP_CHANNEL, request) as Promise<PageClip>,
  };
}
