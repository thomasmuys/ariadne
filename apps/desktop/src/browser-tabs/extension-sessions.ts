import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  session as electronSession,
  webContents,
  type Session,
  type WebContents,
} from 'electron';
import type { ElectronChromeExtensions } from 'electron-chrome-extensions';
import type { AppWindows } from '../app-windows.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import { webUrl } from './address.ts';
import type { BrowserState } from './browser-state.ts';
import {
  BROWSER_EXTENSION_ACTION_CHANNEL,
  BROWSER_EXTENSIONS_CHANNEL,
  GET_BROWSER_EXTENSIONS_CHANNEL,
} from './extension-channels.ts';
import { ExtensionService } from './extension-service.ts';
import {
  CHROME_WEB_STORE_URL,
  isExtensionPage,
  parseExtensionAction,
} from './extensions.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';
import type { ProfileService } from './profile-service.ts';
import { setUpWebStore } from './web-store-sessions.ts';
import type { WindowTabs } from './window-tabs.ts';

/** Longest extensions file read: 12 profiles of 20 extensions with long folders. */
const MAX_EXTENSIONS_FILE_CHARS = 1024 * 1024;

/** What the browser's tabs tell the extensions. */
export interface ExtensionSupport {
  /** The extensions turned on in each profile, loaded into its session as it opens. */
  service(): ExtensionService<Session>;
  /**
   * The user's tab with page `contents` opened in `window`: extensions may
   * list it, act on it and open their popups over it. Agents' tabs are never added.
   */
  addTab(contents: WebContents, window: BrowserWindow): void;
  /** A window's tabs changed: the user's tab it shows is the one extensions act on. */
  show(state: BrowserState): void;
}

/** What an extension asks of a new tab (`chrome.tabs.create`) that Ariadne reads. */
interface TabDetails {
  url?: string;
  windowId?: number;
}

/** How extensions open, show and close tabs: in Ariadne's own tabs. */
interface TabHost {
  windows: AppWindows;
  tabsOfWindow(window: BrowserWindow): WindowTabs;
}

/**
 * Extension support (`electron-chrome-extensions`: tabs, toolbar buttons
 * and their popups) for each profile's session, set up the first time an
 * extension loads there. Its module is loaded only then, once the app is
 * ready: at load before that it registers a scheme of its own, and Electron
 * takes those only once (`registerAppSchemes`).
 */
export function setUpExtensions(
  host: TabHost,
  profiles: () => ProfileService<Session>,
): ExtensionSupport {
  const { windows } = host;
  /** The user's tabs, to add to a session's support once it has one. */
  const userTabs = new Map<WebContents, BrowserWindow>();
  const support = new Map<Session, ElectronChromeExtensions>();
  const profileOf = new Map<Session, string>();
  /** Profiles whose session is open, by id: extensions' calls reach only these. */
  const opened = new Map<string, Session>();
  /** The page each session last showed extensions as the active tab. */
  const shownIn = new Map<Session, WebContents>();
  let module: Promise<typeof import('electron-chrome-extensions')> | undefined;
  /** Draws the buttons' pictures, once extension support has loaded. */
  let serveIcon: IconHandler | undefined;

  const modulePromise = () => {
    module ??= import('electron-chrome-extensions').then((loaded) => {
      // Windows show a profile's toolbar buttons by its id (the toolbar's
      // "partition"); their pictures come from the windows' own session.
      // A profile whose session isn't open yet has no extensions running:
      // the default session, which runs none, answers for it, so a call
      // never opens a session.
      loaded.setSessionPartitionResolver(
        (profile) => opened.get(profile) ?? electronSession.defaultSession,
      );
      loaded.ElectronChromeExtensions.handleCRXProtocol(
        iconCatcher((handler) => {
          serveIcon = handler;
        }),
      );
      return loaded;
    });
    return module;
  };

  async function supportFor(session: Session): Promise<void> {
    if (support.has(session)) return;
    const { ElectronChromeExtensions } = await modulePromise();
    if (support.has(session)) return;
    const made = new ElectronChromeExtensions({
      session,
      createTab: (details: TabDetails) =>
        new Promise((resolve) => {
          resolve(openTab(host, profileOf.get(session), details));
        }),
      selectTab: (contents, window) =>
        tabAction(host, contents, window, 'select'),
      removeTab: (contents, window) =>
        tabAction(host, contents, window, 'close'),
    });
    support.set(session, made);
    for (const [contents, window] of userTabs) {
      if (contents.session === session) made.addTab(contents, window);
    }
  }

  const webStore = setUpWebStore({
    service: () => service(),
    isUserTab: (contents) => userTabs.has(contents),
    profileName: (profile) => profileName(profiles(), profile),
    prepare: (session) => supportFor(session),
  });

  let made: ExtensionService<Session> | undefined;
  function service(): ExtensionService<Session> {
    if (made) return made;
    const file = join(app.getPath('userData'), 'browser-extensions.json');
    made = new ExtensionService<Session>({
      saved: readJsonFile(file, MAX_EXTENSIONS_FILE_CHARS),
      save: (saved) => writeJsonFile(file, { profiles: saved }),
      broadcast: (state) => windows.send(BROWSER_EXTENSIONS_CHANNEL, state),
      sessionOf(profile) {
        const session = profiles().sessionOf(profile);
        profileOf.set(session, profile);
        opened.set(profile, session);
        guardExtensionPages(host, session, profile);
        if (profile !== AGENT_PROFILE_ID) {
          webStore.enable(profile, session).catch((error: unknown) => {
            console.warn('Could not set up the Chrome Web Store', error);
          });
        }
        return session;
      },
      async load(session, { folder, store }) {
        await supportFor(session);
        const loaded = store
          ? await webStore.load(session, folder)
          : await session.extensions.loadExtension(folder);
        return { id: loaded.id, name: loaded.name, version: loaded.version };
      },
      unload: stopExtension,
      discard: (folder) => webStore.discard(folder),
      chooseFolder: () => chooseFolder(),
    });
    return made;
  }

  // Windows load the buttons' pictures from crx: URLs. A window keeps the
  // handler its session had when it was made, so the scheme is handled
  // before the first window opens, and passed on once support has loaded.
  void app.whenReady().then(() => {
    electronSession.defaultSession.protocol.handle(
      'crx',
      (request) => serveIcon?.(request) ?? new Response(null, { status: 404 }),
    );
  });
  windows.handle(GET_BROWSER_EXTENSIONS_CHANNEL, () => service().state());
  windows.handle(BROWSER_EXTENSION_ACTION_CHANNEL, (_event, value) => {
    const action = parseExtensionAction(value);
    if (!action) throw new Error('Not an extension action');
    profiles().check(action.profile);
    if (action.type !== 'store') return service().act(action);
    // Opens the store in the profile once its pages can install there.
    const session = service().sessionOf(action.profile);
    return webStore.enable(action.profile, session).then(() => {
      openTab(host, action.profile, { url: CHROME_WEB_STORE_URL });
    });
  });

  return {
    service,
    addTab(contents, window) {
      userTabs.set(contents, window);
      contents.once('destroyed', () => userTabs.delete(contents));
      support.get(contents.session)?.addTab(contents, window);
    },
    show(state) {
      const shown = state.tabs.find((tab) => tab.id === state.activeId);
      if (!shown || shown.byAgent || shown.pageId === undefined) return;
      const page = webContents.fromId(shown.pageId);
      // Selecting a tab changes the window's tabs again: tell each session
      // only when its shown page changed.
      if (!page || shownIn.get(page.session) === page) return;
      shownIn.set(page.session, page);
      support.get(page.session)?.selectTab(page);
    },
  };
}

/** Stops extension `id` in `session`; false when it wasn't running. */
function stopExtension(session: Session, id: string): boolean {
  if (!session.extensions.getExtension(id)) return false;
  session.extensions.removeExtension(id);
  return true;
}

/** A profile's name as the user sees it, or its id once it is gone. */
function profileName(profiles: ProfileService<Session>, id: string): string {
  return profiles.state().profiles.find((p) => p.id === id)?.name ?? id;
}

type IconHandler = (request: Request) => Response | Promise<Response>;

/**
 * A stand-in session for `handleCRXProtocol` that only takes the handler it
 * registers. Handled on a real session after a window opened, the scheme
 * would not reach that window (see `setUpExtensions`).
 */
function iconCatcher(take: (handler: IconHandler) => void): Session {
  const protocol: Pick<
    Electron.Protocol,
    'handle' | 'isProtocolHandled' | 'unhandle'
  > = {
    handle: (_scheme, handler) => take(handler),
    isProtocolHandled: () => false,
    unhandle: () => undefined,
  };
  // It reads nothing else of the session.
  return { protocol } as unknown as Session;
}

/** Asks for an unpacked extension's folder, over the focused window. */
async function chooseFolder(): Promise<string | undefined> {
  const options: Electron.OpenDialogOptions = {
    title: 'Add an extension',
    buttonLabel: 'Add extension',
    message: 'Choose the folder that holds the extension’s manifest.json.',
    properties: ['openDirectory'],
  };
  const window = BrowserWindow.getFocusedWindow();
  const { canceled, filePaths } = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return canceled ? undefined : filePaths[0];
}

/**
 * An extension opens a web page in a new tab of the window it names (or
 * the focused one), in its own profile; other addresses are refused.
 */
function openTab(
  host: TabHost,
  profile: string | undefined,
  details: TabDetails,
): [WebContents, BrowserWindow] {
  const url = details.url && webUrl(details.url);
  if (!url || !profile)
    throw new Error('Ariadne opens only web pages in tabs.');
  const named = BrowserWindow.fromId(details.windowId ?? -1);
  const ours = host.windows.contents();
  const window =
    named && ours.includes(named.webContents)
      ? named
      : host.windows.focusedOrFirst();
  if (!window) throw new Error('No window is open.');
  const tabs = host.tabsOfWindow(window);
  tabs.act({ type: 'open', text: url, profile });
  const { activeId, tabs: list } = tabs.state();
  const pageId = list.find((tab) => tab.id === activeId)?.pageId;
  const contents =
    pageId === undefined ? undefined : webContents.fromId(pageId);
  if (!contents) throw new Error('The tab did not open.');
  return [contents, window];
}

/** An extension shows or closes one of the user's tabs. */
function tabAction(
  host: TabHost,
  contents: WebContents,
  window: Electron.BaseWindow,
  type: 'select' | 'close',
): void {
  if (!(window instanceof BrowserWindow) || window.isDestroyed()) return;
  const tabs = host.tabsOfWindow(window);
  const tab = tabs.tabOf(contents);
  if (tab && !tab.byAgent) tabs.act({ type, id: tab.id });
}

/**
 * Pages in a profile's session open no windows of their own: a web link
 * goes to a new tab in the profile, anything else is refused. The user's
 * tabs set their own handler after this one. An extension's own pages
 * (popups, options) never leave the extension: a web link they follow opens
 * in a tab too. Added once per session; agents' own profile runs no extensions.
 */
const guarded = new WeakSet<Session>();
function guardExtensionPages(
  host: TabHost,
  session: Session,
  profile: string,
): void {
  if (guarded.has(session) || profile === AGENT_PROFILE_ID) return;
  guarded.add(session);
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session !== session) return;
    contents.setWindowOpenHandler(({ url }) => {
      if (webUrl(url)) openTabSafely(host, profile, url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (!isExtensionPage(contents.getURL()) || isExtensionPage(url)) return;
      event.preventDefault();
      if (webUrl(url)) openTabSafely(host, profile, url);
    });
  });
}

function openTabSafely(host: TabHost, profile: string, url: string): void {
  try {
    openTab(host, profile, { url });
  } catch {
    // No window is open: the link is dropped.
  }
}
