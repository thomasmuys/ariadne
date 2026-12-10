import { listen, type RendererIpc } from '../bridge-ipc.ts';
import type {
  BrowserAction,
  BrowserState,
  ClipRequest,
  PageClip,
} from './browser-state.ts';
import type { DownloadAction, DownloadsState } from './downloads.ts';
import type { LinkTarget } from './link-target.ts';
import type { BrowserProfiles, ProfileAction } from './profiles.ts';

/** A window asks for its web tabs' `BrowserState`; main pushes changes on STATE. */
export const GET_BROWSER_STATE_CHANNEL = 'ariadne:get-browser-state';
export const BROWSER_STATE_CHANNEL = 'ariadne:browser-state';
/** A window sends a `BrowserAction` to its tabs. */
export const BROWSER_ACTION_CHANNEL = 'ariadne:browser-action';
/** Main asks a window to put the cursor in its address bar (Ctrl+L, Ctrl+T). */
export const BROWSER_FOCUS_ADDRESS_CHANNEL = 'ariadne:browser-focus-address';
/** Main asks a window to open its find bar (Ctrl+F in a page or the window). */
export const BROWSER_FIND_CHANNEL = 'ariadne:browser-find';
/** A window reads a clip (`ClipRequest`) from one of its tabs' pages. */
export const BROWSER_CLIP_CHANNEL = 'ariadne:browser-clip';

/** A window asks for the `BrowserProfiles`; main pushes changes to every window on PROFILES. */
export const GET_BROWSER_PROFILES_CHANNEL = 'ariadne:get-browser-profiles';
export const BROWSER_PROFILES_CHANNEL = 'ariadne:browser-profiles';
/** A window adds, renames or deletes a profile (`ProfileAction`). */
export const BROWSER_PROFILE_ACTION_CHANNEL = 'ariadne:browser-profile-action';

/** A window asks for the `DownloadsState`; main pushes changes to every window on DOWNLOADS. */
export const GET_DOWNLOADS_CHANNEL = 'ariadne:get-downloads';
export const DOWNLOADS_CHANNEL = 'ariadne:downloads';
/** A window opens, shows, cancels or clears downloads, or changes their folder (`DownloadAction`). */
export const DOWNLOAD_ACTION_CHANNEL = 'ariadne:download-action';

/** A window opens a web link where Settings › Browser says (`LinkTarget`). */
export const OPEN_WEB_LINK_CHANNEL = 'ariadne:open-web-link';
/** Main asks a window to show its browser, where it just opened a link. */
export const SHOW_BROWSER_CHANNEL = 'ariadne:show-browser';
/** A window asks for the `LinkTarget`; main pushes changes to every window on LINK_TARGET. */
export const GET_LINK_TARGET_CHANNEL = 'ariadne:get-link-target';
export const LINK_TARGET_CHANNEL = 'ariadne:link-target';
export const SET_LINK_TARGET_CHANNEL = 'ariadne:set-link-target';

/** A window's web tabs. */
export interface BrowserApi {
  /** This window's web tabs. */
  getBrowserState(): Promise<BrowserState>;
  onBrowserState(listener: (state: BrowserState) => void): () => void;
  /** Opens, closes, steers or places this window's web tabs. */
  browserAction(action: BrowserAction): Promise<void>;
  /** Called when a key pressed in a web page asks for the address bar. */
  onBrowserFocusAddress(listener: () => void): () => void;
  /** Called when Ctrl+F asks for the find bar. */
  onBrowserFind(listener: () => void): () => void;
  /** Reads the text selected in a tab's page, or its article, to clip it. */
  readClip(request: ClipRequest): Promise<PageClip>;
  /** The browser profiles, the same in every window. */
  getBrowserProfiles(): Promise<BrowserProfiles>;
  onBrowserProfiles(listener: (profiles: BrowserProfiles) => void): () => void;
  /** Adds, renames or deletes a profile; a deleted one's tabs close everywhere. */
  browserProfileAction(action: ProfileAction): Promise<void>;
  /** This session's downloads and their folder, the same in every window. */
  getDownloads(): Promise<DownloadsState>;
  onDownloads(listener: (state: DownloadsState) => void): () => void;
  /** Acts on a download or the downloads folder; rejects with a reason to show. */
  downloadAction(action: DownloadAction): Promise<void>;
  /**
   * Opens an http(s) link from Ariadne's own content in a new tab of this
   * window's browser, which then shows, or in the system browser when
   * Settings › Browser says so.
   */
  openWebLink(url: string): Promise<void>;
  /** Called when main opened a link in this window's tabs. */
  onShowBrowser(listener: () => void): () => void;
  /** Where web links open, the same in every window. */
  getLinkTarget(): Promise<LinkTarget>;
  onLinkTarget(listener: (target: LinkTarget) => void): () => void;
  setLinkTarget(target: LinkTarget): Promise<void>;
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
    onBrowserFind: (listener) =>
      listen(ipc, BROWSER_FIND_CHANNEL, () => listener()),
    readClip: (request) =>
      ipc.invoke(BROWSER_CLIP_CHANNEL, request) as Promise<PageClip>,
    getBrowserProfiles: () =>
      ipc.invoke(GET_BROWSER_PROFILES_CHANNEL) as Promise<BrowserProfiles>,
    onBrowserProfiles: (listener) =>
      listen(ipc, BROWSER_PROFILES_CHANNEL, listener),
    browserProfileAction: (action) =>
      ipc.invoke(BROWSER_PROFILE_ACTION_CHANNEL, action) as Promise<void>,
    getDownloads: () =>
      ipc.invoke(GET_DOWNLOADS_CHANNEL) as Promise<DownloadsState>,
    onDownloads: (listener) => listen(ipc, DOWNLOADS_CHANNEL, listener),
    downloadAction: (action) =>
      ipc.invoke(DOWNLOAD_ACTION_CHANNEL, action) as Promise<void>,
    openWebLink: (url) =>
      ipc.invoke(OPEN_WEB_LINK_CHANNEL, url) as Promise<void>,
    onShowBrowser: (listener) =>
      listen(ipc, SHOW_BROWSER_CHANNEL, () => listener()),
    getLinkTarget: () =>
      ipc.invoke(GET_LINK_TARGET_CHANNEL) as Promise<LinkTarget>,
    onLinkTarget: (listener) => listen(ipc, LINK_TARGET_CHANNEL, listener),
    setLinkTarget: (target) =>
      ipc.invoke(SET_LINK_TARGET_CHANNEL, target) as Promise<void>,
  };
}
