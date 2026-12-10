import { ipcMain, type WebContents } from 'electron';
import { PageId, RunId, RpcMethods, type HostEvent } from '@ariadne/contracts';
import type { AppWindows } from './app-windows.ts';
import type { CaptureWindow } from './capture-window.ts';
import { ChatRoutes } from './chat-routes.ts';
import type { HostClient } from './host-client.ts';
import {
  GET_HOST_STATE_CHANNEL,
  HOST_EVENT_CHANNEL,
  HOST_STATE_CHANNEL,
  RPC_CHANNEL,
  WATCH_PAGES_CHANNEL,
  WATCH_RUNS_CHANNEL,
} from './host-channels.ts';
import { mayCall, type RendererMethod } from './ipc.ts';
import { PageWatch } from './page-watch.ts';
import { RunWatch } from './run-watch.ts';

const WatchedIds = PageId.array().max(1000);
const WatchedRuns = RunId.array().max(1000);

interface Bridge {
  windows: AppWindows;
  capture: CaptureWindow;
  client: HostClient;
}

export interface HostBridge {
  /** The windows that show run `runId` now. */
  readonly showing: (runId: string) => WebContents[];
}

/**
 * Connects the windows to the one host connection: their calls go out, and
 * host events and the connection's state come back to the windows they
 * concern. Windows never talk to the host directly.
 */
export function bridgeHost(bridge: Bridge): HostBridge {
  const { windows, capture, client } = bridge;
  ipcMain.handle(GET_HOST_STATE_CHANNEL, (event) => {
    if (
      !windows.isOwnFrame(event.senderFrame) &&
      !capture.isFrame(event.senderFrame)
    )
      throw new Error('Not allowed');
    return client.state;
  });
  // Pages each window has open, so changes reach the windows showing them.
  const pages = watchFromWindows(bridge, {
    channel: WATCH_PAGES_CHANNEL,
    parse: (ids) => WatchedIds.safeParse(ids).data,
    watch: new PageWatch<WebContents>(),
    method: 'pages.watch',
  });
  // Runs each window shows, so their events reach those windows only.
  const runs = watchFromWindows(bridge, {
    channel: WATCH_RUNS_CHANNEL,
    parse: (ids) => WatchedRuns.safeParse(ids).data,
    watch: new RunWatch<WebContents>(),
    method: 'runs.watch',
  });
  const notify = (event: HostEvent, except?: WebContents) => {
    // Every window shows the tree and the tasks; page content goes only to
    // the windows that have that page open.
    const targets =
      event.event !== 'page.updated'
        ? windows.contents(except)
        : pages.watch.targets(event, except);
    for (const contents of targets) sendTo(contents, event);
  };
  const chats = routeChats(client);
  client.onEvent((event) => {
    // Agents' requests for tabs are main's to answer (browser-tabs.ts).
    if (event.event === 'browser.request') return;
    if (event.event === 'run.events') {
      for (const contents of runs.watch.targets(event.data.runId))
        sendTo(contents, event);
    } else if (!chats.route(event)) {
      notify(event);
    }
  });
  ipcMain.handle(
    RPC_CHANNEL,
    async (event, method: unknown, params: unknown) => {
      // The capture window may only add notes and tasks.
      const frame = windows.isOwnFrame(event.senderFrame)
        ? 'app'
        : capture.isFrame(event.senderFrame)
          ? 'capture'
          : 'other';
      if (!mayCall(frame, method)) throw new Error('Not allowed');
      const result = await chats.call(event.sender, method, params);
      // Windows share one connection, so the host does not tell the others.
      for (const change of PageWatch.eventsFromWindow(method, params, result))
        notify(change, event.sender);
      return result;
    },
  );
  client.onState((state) => {
    // A new connection starts watching nothing.
    if (state.status === 'connected') {
      pages.send();
      runs.send();
    } else {
      chats.lost();
    }
    windows.send(HOST_STATE_CHANNEL, state);
  });
  return { showing: (runId) => runs.watch.targets(runId) };
}

function sendTo(contents: WebContents | undefined, event: HostEvent): void {
  if (contents && !contents.isDestroyed())
    contents.send(HOST_EVENT_CHANNEL, event);
}

interface WindowWatch {
  set(window: WebContents, ids: readonly string[]): boolean;
  remove(window: WebContents): boolean;
  ids(): string[];
}

/**
 * Keeps the host watching what the windows show: each window sends its ids
 * on `channel`, and the host gets the union whenever it changes, a window
 * closes, or the connection is new.
 */
function watchFromWindows<Watch extends WindowWatch>(
  { windows, client }: Bridge,
  options: {
    channel: string;
    /** The ids a window sent, or undefined when they are not valid. */
    parse: (ids: unknown) => string[] | undefined;
    watch: Watch;
    method: 'pages.watch' | 'runs.watch';
  },
): { watch: Watch; send: () => void } {
  const { watch, method } = options;
  const known = new WeakSet<WebContents>();
  const send = () => {
    if (client.state.status !== 'connected') return;
    client
      .call(method, { ids: watch.ids() })
      .catch((error: unknown) =>
        console.warn(`[main] ${method} failed`, error),
      );
  };
  ipcMain.on(options.channel, (event, ids: unknown) => {
    if (!windows.isOwnFrame(event.senderFrame)) return;
    const parsed = options.parse(ids);
    if (!parsed) return;
    const contents = event.sender;
    if (!known.has(contents)) {
      known.add(contents);
      contents.once('destroyed', () => {
        if (watch.remove(contents)) send();
      });
    }
    if (watch.set(contents, parsed)) send();
  });
  return { watch, send };
}

interface ChatRouter {
  /** Sends a chat event to its window; false for any other event. */
  route(event: HostEvent): boolean;
  /** Makes a window's call, keeping track of the chats it starts or cancels. */
  call(
    sender: WebContents,
    method: RendererMethod,
    params: unknown,
  ): Promise<unknown>;
  /** Replies stop with the connection that carried them. */
  lost(): void;
}

/** Chat replies go only to the window that asked. */
function routeChats(client: HostClient): ChatRouter {
  const chats = new ChatRoutes<WebContents>();
  const known = new WeakSet<WebContents>();
  const cancel = (chatId: string) => {
    client.call('ai.cancel', { chatId }).catch(() => undefined);
  };
  const start = (contents: WebContents, params: unknown) => {
    const parsed = RpcMethods['ai.chat'].params.safeParse(params);
    // The host answers bad params with a clear error.
    if (!parsed.success) return undefined;
    const { chatId } = parsed.data;
    if (!chats.start(chatId, contents)) throw new Error('Chat already running');
    if (!known.has(contents)) {
      known.add(contents);
      // A closed or reloaded window stops paying for its replies.
      const stop = () => {
        for (const id of chats.release(contents)) cancel(id);
      };
      // did-navigate, not did-start-navigation: that one also fires for
      // navigations will-navigate blocks, which would strand the reply.
      contents.on('did-navigate', stop);
      contents.once('destroyed', stop);
    }
    return chatId;
  };
  return {
    /** Sends a chat event to its window; false for any other event. */
    route(event: HostEvent): boolean {
      if (event.event === 'ai.delta' || event.event === 'ai.note') {
        sendTo(chats.owner(event.data.chatId), event);
      } else if (event.event === 'ai.finished') {
        sendTo(chats.owner(event.data.chatId), event);
        chats.finish(event.data.chatId);
      } else {
        return false;
      }
      return true;
    },
    /** Makes a window's call, keeping track of the chats it starts or cancels. */
    async call(
      sender: WebContents,
      method: RendererMethod,
      params: unknown,
    ): Promise<unknown> {
      if (method === 'ai.cancel') {
        const parsed = RpcMethods['ai.cancel'].params.safeParse(params);
        if (parsed.success && chats.owner(parsed.data.chatId) !== sender)
          return { cancelled: false };
      }
      const chatId = method === 'ai.chat' ? start(sender, params) : undefined;
      try {
        // The host validates params against the contracts.
        return await client.call(method, params as never);
      } catch (error) {
        if (chatId) {
          chats.finish(chatId);
          // A timed-out call may still have started the reply.
          cancel(chatId);
        }
        throw error;
      }
    },
    /** Replies stop with the connection that carried them. */
    lost(): void {
      for (const [chatId, contents] of chats.drain()) {
        sendTo(contents, {
          type: 'event',
          event: 'ai.finished',
          data: { chatId, error: 'Lost the connection to the host.' },
        });
      }
    },
  };
}
