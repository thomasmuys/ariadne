import { listen, type RendererIpc } from '../bridge-ipc.ts';
import type {
  BrowserAction,
  BrowserState,
  ClipRequest,
  PageClip,
} from './browser-state.ts';
import type { AdBlockAction, AdBlockState } from './ad-block.ts';
import type { DownloadAction, DownloadsState } from './downloads.ts';
import type { LinkTarget } from './link-target.ts';
import type { OnStart } from './tab-session.ts';
import type { BrowserProfiles, ProfileAction } from './profiles.ts';
import type {
  SitePermissionAction,
  SitePermissionsState,
} from './site-permissions.ts';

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
/** Main asks a window to show its browser: it opened a link there, or a page's notification was clicked. */
export const SHOW_BROWSER_CHANNEL = 'ariadne:show-browser';
/** A window asks for the `LinkTarget`; main pushes changes to every window on LINK_TARGET. */
export const GET_LINK_TARGET_CHANNEL = 'ariadne:get-link-target';
export const LINK_TARGET_CHANNEL = 'ariadne:link-target';
export const SET_LINK_TARGET_CHANNEL = 'ariadne:set-link-target';
/** A window asks what the browser shows at start (`OnStart`); main pushes changes to every window on ON_START. */
export const GET_ON_START_CHANNEL = 'ariadne:get-browser-on-start';
export const ON_START_CHANNEL = 'ariadne:browser-on-start';
export const SET_ON_START_CHANNEL = 'ariadne:set-browser-on-start';
/** A window asks for every site's `SitePermissionsState`; main pushes changes to every window on PERMISSIONS. */
export const GET_SITE_PERMISSIONS_CHANNEL = 'ariadne:get-site-permissions';
export const SITE_PERMISSIONS_CHANNEL = 'ariadne:site-permissions';
/** A window resets a site's answers (`SitePermissionAction`). */
export const SITE_PERMISSION_ACTION_CHANNEL = 'ariadne:site-permission-action';
/** A window asks for the `AdBlockState`; main pushes changes to every window on AD_BLOCK. */
export const GET_AD_BLOCK_CHANNEL = 'ariadne:get-ad-block';
export const AD_BLOCK_CHANNEL = 'ariadne:ad-block';
/** A window turns ad blocking on or off, everywhere or for a site (`AdBlockAction`). */
export const AD_BLOCK_ACTION_CHANNEL = 'ariadne:ad-block-action';
/** A web page's own notification was clicked (sent by `web-tab-preload.ts`). */
export const WEB_NOTIFICATION_CLICK_CHANNEL = 'ariadne:web-notification-click';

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
  /** What the browser shows at start, the same in every window. */
  getOnStart(): Promise<OnStart>;
  onOnStart(listener: (choice: OnStart) => void): () => void;
  setOnStart(choice: OnStart): Promise<void>;
  /** What each site may use, the same in every window. */
  getSitePermissions(): Promise<SitePermissionsState>;
  onSitePermissions(
    listener: (state: SitePermissionsState) => void,
  ): () => void;
  /** Forgets a site's answers, so it asks again. */
  sitePermissionAction(action: SitePermissionAction): Promise<void>;
  /** Whether ads and trackers are blocked, and where not, the same in every window. */
  getAdBlock(): Promise<AdBlockState>;
  onAdBlock(listener: (state: AdBlockState) => void): () => void;
  adBlockAction(action: AdBlockAction): Promise<void>;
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
    getOnStart: () => ipc.invoke(GET_ON_START_CHANNEL) as Promise<OnStart>,
    onOnStart: (listener) => listen(ipc, ON_START_CHANNEL, listener),
    setOnStart: (choice) =>
      ipc.invoke(SET_ON_START_CHANNEL, choice) as Promise<void>,
    getSitePermissions: () =>
      ipc.invoke(GET_SITE_PERMISSIONS_CHANNEL) as Promise<SitePermissionsState>,
    onSitePermissions: (listener) =>
      listen(ipc, SITE_PERMISSIONS_CHANNEL, listener),
    sitePermissionAction: (action) =>
      ipc.invoke(SITE_PERMISSION_ACTION_CHANNEL, action) as Promise<void>,
    getAdBlock: () => ipc.invoke(GET_AD_BLOCK_CHANNEL) as Promise<AdBlockState>,
    onAdBlock: (listener) => listen(ipc, AD_BLOCK_CHANNEL, listener),
    adBlockAction: (action) =>
      ipc.invoke(AD_BLOCK_ACTION_CHANNEL, action) as Promise<void>,
  };
}
