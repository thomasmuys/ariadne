import { listen, type RendererIpc } from '../bridge-ipc.ts';
import type { BrowserExtensionsState, ExtensionAction } from './extensions.ts';

/** A window asks for the `BrowserExtensionsState`; main pushes changes to every window on EXTENSIONS. */
export const GET_BROWSER_EXTENSIONS_CHANNEL = 'ariadne:get-browser-extensions';
export const BROWSER_EXTENSIONS_CHANNEL = 'ariadne:browser-extensions';
/** A window adds, turns on or off, or removes a profile's extension (`ExtensionAction`). */
export const BROWSER_EXTENSION_ACTION_CHANNEL =
  'ariadne:browser-extension-action';

/*
 * The toolbar's buttons speak the protocol of `electron-chrome-extensions`
 * (its own `<browser-action-list>` uses the same calls): a profile's id
 * stands for its session, and main's support answers for the extensions
 * loaded there. Main sends UPDATE to a window that asked to follow a
 * profile whenever a button changes.
 */
const REMOTE_CHANNEL = 'crx-msg-remote';
const UPDATE_CHANNEL = 'browserAction.update';

/** Where a button is, in the window's CSS pixels: the popup opens under it. */
export interface ButtonPlace {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A press of an extension's button: a click opens its popup, a right-click its menu. */
export interface ExtensionPress {
  eventType: 'click' | 'contextmenu';
  extensionId: string;
  /** The page id (`BrowserTab.pageId`) of the tab it acts on. */
  tabId: number;
  anchorRect: ButtonPlace;
}

/** A window's browser extensions and their toolbar buttons. */
export interface ExtensionsApi {
  /** Every profile's extensions, the same in every window. */
  getBrowserExtensions(): Promise<BrowserExtensionsState>;
  onBrowserExtensions(
    listener: (state: BrowserExtensionsState) => void,
  ): () => void;
  /** Adds, turns on or off, or removes an extension; rejects with a reason to show. */
  browserExtensionAction(action: ExtensionAction): Promise<void>;
  /** What the extensions running in `profile` show on their buttons; read with `toolbarButtons`. */
  getExtensionButtons(profile: string): Promise<unknown>;
  /** Calls `listener` whenever a button in `profile` changes, until the returned function is called. */
  watchExtensionButtons(profile: string, listener: () => void): () => void;
  pressExtensionButton(profile: string, press: ExtensionPress): Promise<void>;
}

export function extensionsApi(ipc: RendererIpc): ExtensionsApi {
  const remote = (profile: string, name: string, ...args: unknown[]) =>
    ipc.invoke(REMOTE_CHANNEL, profile, `browserAction.${name}`, ...args);
  return {
    getBrowserExtensions: () =>
      ipc.invoke(
        GET_BROWSER_EXTENSIONS_CHANNEL,
      ) as Promise<BrowserExtensionsState>,
    onBrowserExtensions: (listener) =>
      listen(ipc, BROWSER_EXTENSIONS_CHANNEL, listener),
    browserExtensionAction: (action) =>
      ipc.invoke(BROWSER_EXTENSION_ACTION_CHANNEL, action) as Promise<void>,
    getExtensionButtons: (profile) => remote(profile, 'getState'),
    watchExtensionButtons(profile, listener) {
      const stop = listen(ipc, UPDATE_CHANNEL, () => listener());
      // Main forgets the window when it closes; a failed call only means no updates.
      remote(profile, 'addObserver').catch(() => undefined);
      return () => {
        stop();
        remote(profile, 'removeObserver').catch(() => undefined);
      };
    },
    pressExtensionButton: async (profile, press) => {
      await remote(profile, 'activate', press);
    },
  };
}
