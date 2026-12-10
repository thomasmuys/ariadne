import {
  app,
  BrowserWindow,
  session,
  WebContentsView,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import {
  BROWSER_ACTION_CHANNEL,
  BROWSER_CLIP_CHANNEL,
  BROWSER_FOCUS_ADDRESS_CHANNEL,
  BROWSER_STATE_CHANNEL,
  GET_BROWSER_STATE_CHANNEL,
} from '../ipc.ts';
import { answerAgent, type AgentWindows } from './agent-tabs.ts';
import { parseBrowserAction, parseClipRequest } from './browser-state.ts';
import { WindowTabs } from './window-tabs.ts';

/** Cookies and storage of web tabs, kept apart from the app's own session. */
export const BROWSER_PARTITION = 'persist:browser';

/** Permissions web pages get; everything else is refused. */
const ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
]);

/**
 * The browsing session, set up once: few permissions, and a user agent
 * without Electron's and the app's names, which some sites refuse.
 */
function browserSession(): Session {
  const browsing = session.fromPartition(BROWSER_PARTITION);
  browsing.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  browsing.setPermissionCheckHandler((_contents, permission) =>
    ALLOWED_PERMISSIONS.has(permission),
  );
  const hidden = [`Electron/`, `${app.getName()}/`];
  browsing.setUserAgent(
    browsing
      .getUserAgent()
      .split(' ')
      .filter((part) => !hidden.some((name) => part.startsWith(name)))
      .join(' '),
  );
  // Downloads keep Electron's default: the user picks where to save each one.
  return browsing;
}

/**
 * Web tabs in the app's windows: each window gets its own tabs the first
 * time it or an agent asks, and they close with it. The browsing session is
 * made on first use, once the app is ready. Agents reach the tabs through
 * the host, which this app serves them for.
 */
export function setUpBrowserTabs(
  windows: AppWindows,
  client: HostClient,
): void {
  let browsing: Session | undefined;
  const tabs = new Map<BrowserWindow, WindowTabs>();

  function tabsOf(event: IpcMainInvokeEvent): WindowTabs {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Not allowed');
    return tabsOfWindow(window);
  }

  function tabsOfWindow(window: BrowserWindow): WindowTabs {
    const existing = tabs.get(window);
    if (existing) return existing;
    const viewSession = (browsing ??= browserSession());
    const contents = window.webContents;
    const created = new WindowTabs({
      window,
      createView: () =>
        new WebContentsView({
          webPreferences: {
            session: viewSession,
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
      const open = windows
        .contents()
        .map((contents) => BrowserWindow.fromWebContents(contents))
        .filter((window) => window !== null);
      const focused = BrowserWindow.getFocusedWindow();
      const window = open.find((w) => w === focused) ?? open[0];
      return window && { id: window.id, tabs: tabsOfWindow(window) };
    },
  };
  serveAgents(client, agentWindows);
}

/**
 * Serves the tabs to agents: asks the host for their requests on every
 * connect, and answers each one.
 */
function serveAgents(client: HostClient, agentWindows: AgentWindows): void {
  client.onState((state) => {
    if (state.status !== 'connected') return;
    client.call('browser.serve').catch((error: unknown) => {
      // Agents hear the browser is not available; the app works on.
      console.warn('[browser] could not serve tabs to agents', error);
    });
  });
  client.onEvent((event) => {
    if (event.event !== 'browser.request') return;
    const { requestId, request } = event.data;
    void answerAgent(request, agentWindows).then((answer) =>
      client
        .call('browser.answer', { requestId, answer })
        // The connection dropped: the host already told the agent.
        .catch(() => undefined),
    );
  });
}
