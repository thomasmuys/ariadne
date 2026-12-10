import {
  BrowserWindow,
  WebContentsView,
  type IpcMainInvokeEvent,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  BROWSER_ACTION_CHANNEL,
  BROWSER_CLIP_CHANNEL,
  BROWSER_FOCUS_ADDRESS_CHANNEL,
  BROWSER_STATE_CHANNEL,
  GET_BROWSER_STATE_CHANNEL,
} from './channels.ts';
import { serveAgents, type AgentWindows } from './agent-tabs.ts';
import { parseBrowserAction, parseClipRequest } from './browser-state.ts';
import { setUpProfiles } from './profile-sessions.ts';
import { WindowTabs } from './window-tabs.ts';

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
  const profiles = setUpProfiles(windows, (profile) => {
    for (const own of tabs.values()) own.closeProfile(profile);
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
