import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  WebContentsView,
  type IpcMainInvokeEvent,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import {
  BROWSER_ACTION_CHANNEL,
  BROWSER_CLIP_CHANNEL,
  BROWSER_FIND_CHANNEL,
  BROWSER_FOCUS_ADDRESS_CHANNEL,
  BROWSER_STATE_CHANNEL,
  GET_BROWSER_STATE_CHANNEL,
} from './channels.ts';
import { serveAgents, type AgentWindows } from './agent-tabs.ts';
import { parseBrowserAction, parseClipRequest } from './browser-state.ts';
import { setUpProfiles } from './profile-sessions.ts';
import { WindowTabs } from './window-tabs.ts';
import { ZoomStore } from './zoom.ts';

/**
 * Longest zoom file read, in characters: 500 sites of the longest names in
 * each of 13 profiles fit.
 */
const MAX_ZOOM_FILE_CHARS = 2 * 1024 * 1024;
/** How long zoom changes gather before they are saved: Ctrl+wheel sends one per notch. */
const ZOOM_SAVE_DELAY_MS = 500;

/**
 * Web tabs in the app's windows: each window gets its own tabs the first
 * time it or an agent asks, and they close with it. Each tab browses in a
 * profile's session, made on first use once the app is ready. Agents reach
 * the tabs through the host, which this app serves them for.
 */
export function setUpBrowserTabs(
  windows: AppWindows,
  client: HostClient,
): void {
  const tabs = new Map<BrowserWindow, WindowTabs>();
  let zoom: ZoomStore | undefined;
  /** Read once the app is ready: the data folder is known only then. */
  const zoomStore = () => {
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
  const profiles = setUpProfiles(windows, (profile) => {
    for (const own of tabs.values()) own.closeProfile(profile);
    zoomStore().forget(profile);
  });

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
      createView: (profile) =>
        new WebContentsView({
          webPreferences: {
            session: profiles().sessionOf(profile),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            safeDialogs: true,
          },
        }),
      send: (state) => contents.send(BROWSER_STATE_CHANNEL, state),
      focusAddress: () => contents.send(BROWSER_FOCUS_ADDRESS_CHANNEL),
      openFind: () => contents.send(BROWSER_FIND_CHANNEL),
      zoom: zoomStore(),
    });
    tabs.set(window, created);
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

  const agentWindows: AgentWindows = {
    list: () =>
      [...tabs].map(([window, own]) => ({ id: window.id, tabs: own })),
    target() {
      const window = windows.focusedOrFirst();
      return window && { id: window.id, tabs: tabsOfWindow(window) };
    },
  };
  serveAgents(client, agentWindows);
}
