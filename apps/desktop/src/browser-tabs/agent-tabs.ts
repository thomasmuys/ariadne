import {
  BrowserAnswer,
  MAX_AGENT_ERROR,
  MAX_AGENT_TABS,
  MAX_AGENT_URL,
  type AgentTab,
  type BrowserRequest,
} from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import type { BrowserTab } from './browser-state.ts';
import type { WindowTabs } from './window-tabs.ts';

/** How long an agent's new tab waits for its page; the host waits 30 s in all. */
const AGENT_LOAD_WAIT_MS = 20_000;

/** What agents use of one window's tabs. */
export type AgentWindowTabs = Pick<
  WindowTabs,
  'state' | 'act' | 'openForAgent' | 'closeForAgent' | 'clip'
>;

/** One app window's tabs, with the window's id that agents' tab ids carry. */
export interface AgentWindow {
  id: number;
  tabs: AgentWindowTabs;
}

/** The windows agents work in. */
export interface AgentWindows {
  /** Windows whose tabs exist, in the order they were made. */
  list(): AgentWindow[];
  /** Where an agent's new tab opens, or undefined when no window is open. */
  target(): AgentWindow | undefined;
}

/** The id agents know a tab by: its window's and its own, unique in the app. */
const agentTabId = (windowId: number, tabId: string) => `${windowId}.${tabId}`;

function agentTab(
  windowId: number,
  tab: BrowserTab,
  activeId: string | undefined,
): AgentTab {
  return {
    id: agentTabId(windowId, tab.id),
    url: tab.url.slice(0, MAX_AGENT_URL),
    title: tab.title,
    loading: tab.loading,
    active: tab.id === activeId,
    byAgent: tab.byAgent,
    ...(tab.error ? { error: tab.error.slice(0, MAX_AGENT_ERROR) } : {}),
    // Said only when so: most tabs are silent.
    ...(tab.audible ? { audible: true } : {}),
    ...(tab.muted ? { muted: true } : {}),
    ...(tab.siteMuted ? { siteMuted: true } : {}),
  };
}

/** The window and tab an agent's tab id names, if both are still open. */
function findTab(
  windows: AgentWindows,
  id: string,
): { window: AgentWindow; tab: BrowserTab } | undefined {
  const dot = id.indexOf('.');
  if (dot < 0) return undefined;
  const window = windows
    .list()
    .find((candidate) => String(candidate.id) === id.slice(0, dot));
  const tab = window?.tabs
    .state()
    .tabs.find((candidate) => candidate.id === id.slice(dot + 1));
  return window && tab ? { window, tab } : undefined;
}

const NO_TAB: BrowserAnswer = {
  kind: 'error',
  message: 'No tab has that id. It may have been closed.',
};

async function answer(
  request: BrowserRequest,
  windows: AgentWindows,
): Promise<BrowserAnswer> {
  switch (request.kind) {
    case 'list': {
      const tabs = windows.list().flatMap(({ id, tabs: windowTabs }) => {
        const state = windowTabs.state();
        return state.tabs.map((tab) => agentTab(id, tab, state.activeId));
      });
      return { kind: 'tabs', tabs: tabs.slice(0, MAX_AGENT_TABS) };
    }
    case 'open': {
      const window = windows.target();
      if (!window) {
        return { kind: 'error', message: 'No Ariadne window is open.' };
      }
      const tab = await window.tabs.openForAgent(
        request.url,
        AGENT_LOAD_WAIT_MS,
        request.profile,
      );
      return {
        kind: 'tab',
        tab: agentTab(window.id, tab, window.tabs.state().activeId),
      };
    }
    case 'read': {
      const found = findTab(windows, request.id);
      if (!found) return NO_TAB;
      if (!found.tab.url || found.tab.error) {
        return { kind: 'error', message: 'That tab shows no page.' };
      }
      const clip = await found.window.tabs.clip(found.tab.id, request.part);
      return { kind: 'text', ...clip, url: clip.url.slice(0, MAX_AGENT_URL) };
    }
    case 'close': {
      const found = findTab(windows, request.id);
      if (!found) return NO_TAB;
      found.window.tabs.closeForAgent(found.tab.id);
      return { kind: 'closed' };
    }
    case 'mute': {
      const found = findTab(windows, request.id);
      if (!found) return NO_TAB;
      const { tabs } = found.window;
      const type = request.muted ? 'mute' : 'unmute';
      tabs.act({ type, id: found.tab.id });
      const state = tabs.state();
      const tab = state.tabs.find((each) => each.id === found.tab.id);
      if (!tab) return NO_TAB;
      return {
        kind: 'tab',
        tab: agentTab(found.window.id, tab, state.activeId),
      };
    }
  }
}

/**
 * Does what an agent asked of the app's tabs. Never rejects: a refusal or
 * a page that fails becomes an error answer in words the agent can act on.
 */
export async function answerAgent(
  request: BrowserRequest,
  windows: AgentWindows,
): Promise<BrowserAnswer> {
  try {
    const result = BrowserAnswer.safeParse(await answer(request, windows));
    // Main caps what pages give, so this is a bug here, not the page's doing.
    if (result.success) return result.data;
    return {
      kind: 'error',
      message: 'The tab gave an answer Ariadne cannot send.',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'error', message: message.slice(0, MAX_AGENT_ERROR) };
  }
}

/** What serving agents uses of the host connection. */
export type AgentHost = Pick<HostClient, 'call' | 'onState' | 'onEvent'>;

/**
 * Serves the tabs to agents: asks the host for their requests on every
 * connect, and answers each one.
 */
export function serveAgents(client: AgentHost, windows: AgentWindows): void {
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
    void answerAgent(request, windows).then((answer) =>
      client
        .call('browser.answer', { requestId, answer })
        // The connection dropped: the host already told the agent.
        .catch(() => undefined),
    );
  });
}
