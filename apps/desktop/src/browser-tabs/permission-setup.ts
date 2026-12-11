import { join } from 'node:path';
import {
  app,
  ipcMain,
  type BrowserWindow,
  type DisplayMediaRequestHandlerHandlerRequest,
  type PermissionCheckHandlerHandlerDetails,
  type PermissionRequest as ElectronPermissionRequest,
  type WebContents,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import type { BrowserTab } from './browser-state.ts';
import {
  GET_SITE_PERMISSIONS_CHANNEL,
  SITE_PERMISSION_ACTION_CHANNEL,
  SITE_PERMISSIONS_CHANNEL,
  SHOW_BROWSER_CHANNEL,
  WEB_NOTIFICATION_CLICK_CHANNEL,
} from './channels.ts';
import { ScreenShare, type DisplayCallback } from './screen-share.ts';
import {
  checkAnswer,
  checkedKind,
  decide,
  originOf,
  parseSitePermissionAction,
  requestedKinds,
  SitePermissionStore,
} from './site-permissions.ts';
import type { WindowTabs } from './window-tabs.ts';

/** Longest permissions file read, in characters: 500 sites in each of 13 profiles fit. */
const MAX_PERMISSION_FILE_CHARS = 2 * 1024 * 1024;
/** How often one tab's notification clicks may bring the window forward. */
const CLICK_INTERVAL_MS = 1000;

/** The tab a page belongs to, with its window's tabs. */
export interface FoundTab {
  window: BrowserWindow;
  tabs: WindowTabs;
  tab: BrowserTab;
}

/** What a profile's session asks about each permission (`profile-sessions.ts`). */
export interface SessionPermissions {
  request(
    contents: WebContents,
    permission: string,
    callback: (granted: boolean) => void,
    details: ElectronPermissionRequest & { mediaTypes?: string[] },
  ): void;
  check(
    contents: WebContents | null,
    permission: string,
    details: PermissionCheckHandlerHandlerDetails,
  ): boolean;
  /** A page asks to share a screen or window (`getDisplayMedia`). */
  display(
    request: DisplayMediaRequestHandlerHandlerRequest,
    callback: DisplayCallback,
  ): void;
}

export interface SitePermissions {
  session: SessionPermissions;
  /** Forgets a deleted profile's answers. */
  forget(profile: string): void;
}

/**
 * What web pages may use: the answers per site and profile, kept in a file,
 * the questions on each tab's bar, and the lists every window shows. A
 * click on a page's notification brings its tab forward.
 */
export function setUpSitePermissions(
  windows: AppWindows,
  find: (contents: WebContents) => FoundTab | undefined,
): SitePermissions {
  const store = lazyStore(windows);

  /** The tab a request is from, unless it is an agent's or not a tab at all. */
  const userTab = (contents: WebContents | null) => {
    const found = contents && !contents.isDestroyed() && find(contents);
    return found && !found.tab.byAgent ? found : undefined;
  };

  const share = new ScreenShare(userTab);

  const session: SessionPermissions = {
    request(contents, permission, respond, details) {
      const kinds = requestedKinds(permission, details.mediaTypes);
      if (kinds === 'always') return respond(true);
      const found = userTab(contents);
      const callback = found
        ? inCallWhenGiven(found, permission, respond)
        : respond;
      // Asked for the page the tab shows: a frame inside it asks as that site.
      const origin = originOf(contents.getURL());
      if (!found || !origin) return callback(false);
      // A request from a page the tab already left is not the new site's.
      if (details.isMainFrame && originOf(details.requestingUrl) !== origin)
        return callback(false);
      // The screen to share is picked on the bar, by the display handler.
      if (permission === 'display-capture')
        return share.grant(contents, callback);
      if (!kinds) return callback(false);
      const { profile } = found.tab;
      const check = () => decide(store().answers(profile, origin), kinds);
      const answer = check();
      if (typeof answer === 'boolean') return callback(answer);
      found.tabs.askPermission(found.tab.id, {
        origin,
        check,
        remember: (asked, given) => store().set(profile, origin, asked, given),
        done: callback,
      });
    },
    check(contents, permission, details) {
      const kind = checkedKind(permission, details.mediaType);
      if (kind === 'always') return true;
      const found = userTab(contents);
      const origin = contents && originOf(contents.getURL());
      if (!kind || !found || !origin) return false;
      return checkAnswer(store().answers(found.tab.profile, origin), kind);
    },
    display: (request, callback) => share.display(request, callback),
  };

  watchNotificationClicks(find, (found) => {
    const origin = originOf(found.tab.url);
    if (!origin) return false;
    return store().answers(found.tab.profile, origin).notifications === 'allow';
  });

  windows.handle(GET_SITE_PERMISSIONS_CHANNEL, () => store().state());
  windows.handle(SITE_PERMISSION_ACTION_CHANNEL, (_event, value) => {
    const action = parseSitePermissionAction(value);
    if (!action) throw new Error('Not a site permission action');
    store().reset(action.profile, action.origin);
  });
  return { session, forget: (profile) => store().forget(profile) };
}

/**
 * A tab given the camera, microphone or a screen to share is in a call,
 * which keeps it awake (`tab-sleep.ts`).
 */
function inCallWhenGiven(
  { tabs, tab }: FoundTab,
  permission: string,
  callback: (granted: boolean) => void,
): (granted: boolean) => void {
  if (permission !== 'media' && permission !== 'display-capture')
    return callback;
  return (granted) => {
    if (granted) tabs.inCall(tab.id);
    callback(granted);
  };
}

/**
 * A click on a page's own notification (told by `web-tab-preload.ts`)
 * shows its tab and brings the window forward, if the site may notify.
 */
function watchNotificationClicks(
  find: (contents: WebContents) => FoundTab | undefined,
  allowed: (found: FoundTab) => boolean,
): void {
  const lastClick = new WeakMap<WebContents, number>();
  ipcMain.on(WEB_NOTIFICATION_CLICK_CHANNEL, (event) => {
    const contents = event.sender;
    const found = find(contents);
    // Only a tab's own page, never a frame inside it.
    if (!found || found.tab.byAgent || event.senderFrame !== contents.mainFrame)
      return;
    if (!allowed(found)) return;
    const now = Date.now();
    if (now - (lastClick.get(contents) ?? -Infinity) < CLICK_INTERVAL_MS)
      return;
    lastClick.set(contents, now);
    const { window } = found;
    if (window.isDestroyed()) return;
    found.tabs.showTab(found.tab.id);
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    window.webContents.send(SHOW_BROWSER_CHANNEL);
  });
}

/**
 * The answers, kept in a file and sent to every window after each change.
 * Read on first use, once the app is ready: the data folder is known only then.
 */
function lazyStore(windows: AppWindows): () => SitePermissionStore {
  let store: SitePermissionStore | undefined;
  return () => {
    if (store) return store;
    const file = join(app.getPath('userData'), 'browser-permissions.json');
    const made = new SitePermissionStore({
      saved: readJsonFile(file, MAX_PERMISSION_FILE_CHARS),
      save(data) {
        try {
          writeJsonFile(file, data);
        } catch (error) {
          // The answer holds this session; only remembering it failed.
          console.warn('Could not save site permissions', error);
        }
      },
    });
    made.onChange(() => windows.send(SITE_PERMISSIONS_CHANNEL, made.state()));
    store = made;
    return made;
  };
}
