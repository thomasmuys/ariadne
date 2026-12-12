import { PANEL_RADIUS } from '../theme.ts';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  shell,
  WebContentsView,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import { stepWindow } from '../app-history/history-buttons.ts';
import type { HistoryStep } from '../app-history/channels.ts';
import type { HostClient } from '../host-client.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import {
  BROWSER_ACTION_CHANNEL,
  BROWSER_CLIP_CHANNEL,
  BROWSER_FIND_CHANNEL,
  BROWSER_FOCUS_ADDRESS_CHANNEL,
  BROWSER_STATE_CHANNEL,
  DOWNLOAD_ACTION_CHANNEL,
  DOWNLOADS_CHANNEL,
  GET_BROWSER_STATE_CHANNEL,
  GET_DOWNLOADS_CHANNEL,
} from './channels.ts';
import { DownloadFolderStore, writeNewFile } from './download-folder.ts';
import { DownloadService } from './download-service.ts';
import { pdfSaver } from './tab-print.ts';
import { parseDownloadAction } from './downloads.ts';
import { setUpAdBlocking } from './ad-block-setup.ts';
import { serveAgents, type AgentWindows } from './agent-tabs.ts';
import {
  parseBrowserAction,
  parseClipRequest,
  type PageClip,
} from './browser-state.ts';
import { handleBookmarkImport } from './bookmark-import-ipc.ts';
import { handleDefaultBrowser } from './default-browser.ts';
import {
  setUpExtensions,
  type ExtensionSupport,
} from './extension-sessions.ts';
import { handleOpenLinks, type OpenLink } from './open-links.ts';
import { outsideLinkOpener } from './outside-links.ts';
import { setUpSitePermissions, type FoundTab } from './permission-setup.ts';
import { setUpProfiles, type OnDownload } from './profile-sessions.ts';
import { setUpTabSession } from './session-files.ts';
import { pageSeen } from './visits.ts';
import { fetchIcon, SiteIcons } from './site-icons.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';
import { WindowTabs } from './window-tabs.ts';
import { MutedSites } from './muted-sites.ts';
import { ZoomStore } from './zoom.ts';

/**
 * Longest zoom file read, in characters: 500 sites of the longest names in
 * each of 13 profiles fit.
 */
const MAX_ZOOM_FILE_CHARS = 2 * 1024 * 1024;
/** How long zoom changes gather before they are saved: Ctrl+wheel sends one per notch. */
const ZOOM_SAVE_DELAY_MS = 500;

/** The script each web page gets (`web-tab-preload.ts`). */
const WEB_TAB_PRELOAD = join(import.meta.dirname, 'web-tab-preload.cjs');

/** What the rest of main asks of the web tabs. */
export interface BrowserTabs {
  /**
   * Steps the window's shown tab back or forward through its pages; false
   * when the browser is hidden or the tab has no page that way.
   */
  stepTab: (window: BrowserWindow, step: HistoryStep) => boolean;
  /** Opens a web link clicked in the window's own content where the user chose. */
  openLink: OpenLink;
  /**
   * Opens links from other apps (Ariadne as the default browser) in new
   * tabs and brings the window forward.
   */
  openOutsideLinks: (links: readonly string[]) => void;
  /** The user's web page showing in `window`, for quick capture to offer. */
  frontPage: (window: BrowserWindow) => Promise<PageClip | undefined>;
}

/**
 * Web tabs in the app's windows: each window gets its own tabs the first
 * time it or an agent asks, and they close with it. Each tab browses in a
 * profile's session, made on first use once the app is ready. Agents reach
 * the tabs through the host, which this app serves them for.
 */
export function setUpBrowserTabs(
  windows: AppWindows,
  client: HostClient,
): BrowserTabs {
  const tabs = new Map<BrowserWindow, WindowTabs>();
  const zoomStore = lazyZoomStore();
  const mutedSites = lazyMutedSites();
  const downloads = setUpDownloads(windows);
  const icons = siteIcons(client);
  /** The tab whose page `contents` is, in whichever window. */
  const findTab = (contents: WebContents): FoundTab | undefined => {
    for (const [window, own] of tabs) {
      const tab = own.tabOf(contents);
      if (tab) return { window, tabs: own, tab };
    }
    return undefined;
  };
  const onDownload: OnDownload = (event, item, contents) => {
    const found = contents && findTab(contents);
    // Only the user's own tabs download; agents' tabs and anything else may not.
    if (!found || found.tab.byAgent) {
      event.preventDefault();
      return;
    }
    downloads().start(item);
    // A tab opened only for the file (a link to a new tab) has nothing to show.
    found.tabs.closeIfBlank(found.tab.id);
  };
  const permissions = setUpSitePermissions(windows, findTab);
  const profiles = setUpProfiles(
    windows,
    (profile) => {
      for (const own of tabs.values()) own.closeProfile(profile);
      extensions.service().forget(profile);
      zoomStore().forget(profile);
      permissions.forget(profile);
      // A profile's history goes with it.
      client
        .call('browserHistory.clear', { profile, range: 'all' })
        .catch((error: unknown) => {
          console.warn('Could not clear the deleted profile’s history', error);
        });
    },
    {
      onDownload,
      permissions: permissions.session,
      adBlocking: setUpAdBlocking(windows, findTab),
    },
  );
  const extensions = setUpExtensions({ windows, tabsOfWindow }, profiles);
  const sessionStore = setUpTabSession(windows, (profile) =>
    profiles().check(profile),
  );

  function tabsOf(event: IpcMainInvokeEvent): WindowTabs {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Not allowed');
    return tabsOfWindow(window);
  }

  function tabsOfWindow(window: BrowserWindow): WindowTabs {
    const existing = tabs.get(window);
    if (existing) return existing;
    const contents = window.webContents;
    const created = new WindowTabs({
      window,
      createView: (profile, byAgent) =>
        tabView(extensions, icons, { profile, byAgent, window }),
      send(state) {
        extensions.show(state);
        contents.send(BROWSER_STATE_CHANNEL, state);
      },
      focusAddress: () => contents.send(BROWSER_FOCUS_ADDRESS_CHANNEL),
      openFind: () => contents.send(BROWSER_FIND_CHANNEL),
      stepWindow: (step) => stepWindow(window, step),
      showMenu: (template, at) =>
        Menu.buildFromTemplate(template).popup({ window, ...at }),
      copyText: (text) => {
        clipboard.writeText(text).catch((error: unknown) => {
          console.warn('Could not copy to the clipboard', error);
        });
      },
      savePdf: pdfSaver({
        isUsersTab: (page) => findTab(page)?.tab.byAgent === false,
        save: (...file) => downloads().save(...file),
        country: () => app.getLocaleCountryCode(),
      }),
      zoom: zoomStore(),
      mutedSites: mutedSites(),
      agentProfile: (asked) => profiles().agentProfile(asked),
      session: sessionStore(),
      onPage: (tab, navigated) => recordVisit(client, pageSeen(tab, navigated)),
    });
    tabs.set(window, created);
    // Before its pages close with it: they hold the tabs' Back and Forward.
    window.on('close', () => created.keepSession());
    window.once('closed', () => {
      tabs.delete(window);
      created.dispose();
    });
    return created;
  }

  windows.handle(GET_BROWSER_STATE_CHANNEL, (event) => tabsOf(event).state());
  windows.handle(BROWSER_ACTION_CHANNEL, (event, value) => {
    const action = parseBrowserAction(value);
    if (!action) throw new Error('Not a browser action');
    if (action.type === 'open' && action.profile) {
      profiles().check(action.profile);
    }
    tabsOf(event).act(action);
  });
  windows.handle(BROWSER_CLIP_CHANNEL, (event, value) => {
    const request = parseClipRequest(value);
    if (!request) throw new Error('Not a clip request');
    return tabsOf(event).clip(request.id, request.mode);
  });

  serveAgents(client, agentWindows(windows, tabs, tabsOfWindow));
  const openLink = handleOpenLinks(windows, tabsOfWindow);
  handleDefaultBrowser(windows);
  handleBookmarkImport(windows, client);
  return {
    stepTab: (window, step) => tabs.get(window)?.stepHistory(step) ?? false,
    openLink,
    openOutsideLinks: outsideLinkOpener(windows, tabsOfWindow, profiles),
    frontPage: (window) => frontPage(tabs.get(window)),
  };
}

/**
 * The user's web page showing in a window, for quick capture to offer:
 * its address, title and selected text. None while the browser is hidden.
 */
async function frontPage(
  own: WindowTabs | undefined,
): Promise<PageClip | undefined> {
  const { tabs = [], activeId } = own?.state() ?? {};
  const tab = tabs.find((each) => each.id === activeId);
  if (!own?.shown || !tab?.url || tab.error || tab.asleep || tab.byAgent)
    return undefined;
  // Without the selection, the address alone is still worth offering.
  const selected = await own.clip(tab.id, 'selection').catch(() => undefined);
  return (
    selected ?? {
      url: tab.url,
      title: tab.title,
      markdown: '',
      truncated: false,
    }
  );
}

/**
 * A view for a tab's page in its profile's session, with the profile's
 * extensions loaded; extensions may act on it unless an agent's tab it is.
 * Pages get no Node and only the preload that tells main of a click on
 * their own notification and asks it what hides the page's ads.
 */
function tabView(
  extensions: ExtensionSupport,
  icons: SiteIcons,
  tab: { profile: string; byAgent: boolean; window: BrowserWindow },
): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      session: extensions.service().sessionOf(tab.profile),
      sandbox: true,
      preload: WEB_TAB_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      safeDialogs: true,
    },
  });
  // The page fills the browser view down to the raised view's rounded
  // corners, which CSS can't clip a native view to.
  view.setBorderRadius(PANEL_RADIUS);
  const contents = view.webContents;
  if (!tab.byAgent) extensions.addTab(contents, tab.window);
  // Only the user's own pages: what agents browse stays out of history.
  if (!tab.byAgent && tab.profile !== AGENT_PROFILE_ID) {
    contents.on('page-favicon-updated', (_event, favicons) => {
      void icons.seen(contents.getURL(), favicons, (url) =>
        fetchIcon(contents.session, url),
      );
    });
  }
  return view;
}

/** Shared across windows, once the app knows its data folder. */
function lazyMutedSites(): () => MutedSites {
  let sites: MutedSites | undefined;
  return () =>
    (sites ??= new MutedSites(
      join(app.getPath('userData'), 'browser-muted-sites.json'),
    ));
}

/**
 * How far each site is zoomed, kept in a file. Read on first use, once the
 * app is ready: the data folder is known only then.
 */
function lazyZoomStore(): () => ZoomStore {
  let zoom: ZoomStore | undefined;
  return () => {
    if (zoom) return zoom;
    const file = join(app.getPath('userData'), 'browser-zoom.json');
    let pending: unknown;
    let timer: NodeJS.Timeout | undefined;
    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (pending === undefined) return;
      const data = pending;
      pending = undefined;
      try {
        writeJsonFile(file, data);
      } catch (error) {
        // The zoom still works this session; only remembering it failed.
        console.warn('Could not save the browser zoom', error);
      }
    };
    app.on('will-quit', flush);
    zoom = new ZoomStore({
      saved: readJsonFile(file, MAX_ZOOM_FILE_CHARS),
      save(data) {
        pending = data;
        timer ??= setTimeout(flush, ZOOM_SAVE_DELAY_MS);
      },
    });
    return zoom;
  };
}

/**
 * The windows agents' tabs open in: every window with tabs to list, and the
 * focused one, else the first, to open in.
 */
function agentWindows(
  windows: AppWindows,
  tabs: ReadonlyMap<BrowserWindow, WindowTabs>,
  tabsOfWindow: (window: BrowserWindow) => WindowTabs,
): AgentWindows {
  return {
    list: () =>
      [...tabs].map(([window, own]) => ({ id: window.id, tabs: own })),
    target() {
      const window = windows.focusedOrFirst();
      return window && { id: window.id, tabs: tabsOfWindow(window) };
    },
  };
}

/** Each site's icon, for a new tab's tiles; while the host is away, it misses them. */
function siteIcons(client: HostClient): SiteIcons {
  return new SiteIcons({
    record: (url, icon) =>
      void client
        .call('browserHistory.recordIcon', { url, icon })
        .catch(() => undefined),
  });
}

/** Adds a page to history; while the host is away, history misses it. */
function recordVisit(
  client: HostClient,
  seen: ReturnType<typeof pageSeen>,
): void {
  if (!seen) return;
  // Browsing goes on without the host: a missed visit is all that is lost.
  client.call('browserHistory.record', seen).catch(() => undefined);
}

/**
 * Downloads from the browser's tabs, saved to the folder chosen in Settings
 * (the system's Downloads folder unless one was), and the list every window
 * shows. Made on first use once the app is ready: the folders are known only then.
 */
function setUpDownloads(windows: AppWindows): () => DownloadService {
  let service: DownloadService | undefined;
  const downloads = () => {
    if (service) return service;
    const folders = new DownloadFolderStore(
      join(app.getPath('userData'), 'browser-downloads.json'),
      () => app.getPath('downloads'),
    );
    const made = new DownloadService({
      folder: () => folders.get(),
      async chooseFolder() {
        const options: Electron.OpenDialogOptions = {
          title: 'Save downloads to',
          buttonLabel: 'Choose folder',
          defaultPath: folders.get().folder,
          properties: ['openDirectory', 'createDirectory'],
        };
        const window = BrowserWindow.getFocusedWindow();
        const { canceled, filePaths } = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options);
        const [folder] = filePaths;
        if (canceled || !folder) return false;
        folders.set(folder);
        return true;
      },
      resetFolder: () => folders.set(undefined),
      prepareFolder: (folder) => mkdirSync(folder, { recursive: true }),
      exists: (path) => existsSync(path),
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
      writeFile: writeNewFile,
      broadcast: (state) => windows.send(DOWNLOADS_CHANNEL, state),
      newId: () => `d-${randomBytes(6).toString('hex')}`,
    });
    app.on('will-quit', () => made.dispose());
    service = made;
    return made;
  };
  windows.handle(GET_DOWNLOADS_CHANNEL, () => downloads().state());
  windows.handle(DOWNLOAD_ACTION_CHANNEL, (_event, value) => {
    const action = parseDownloadAction(value);
    if (!action) throw new Error('Not a download action');
    return downloads().act(action);
  });
  return downloads;
}
