import { ipcMain, type WebContents } from 'electron';
import { PageId, RunId, type HostEvent } from '@ariadne/contracts';
import type { AppWindows } from './app-windows.ts';
import type { CaptureWindow } from './capture-window.ts';
import type { HostClient } from './host-client.ts';
import {
  GET_HOST_STATE_CHANNEL,
  HOST_EVENT_CHANNEL,
  HOST_STATE_CHANNEL,
  RPC_CHANNEL,
  WATCH_PAGES_CHANNEL,
  WATCH_RUNS_CHANNEL,
} from './host-channels.ts';
import { mayCall } from './ipc.ts';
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
  client.onEvent((event) => {
    // Only main answers agents' requests for tabs and resource readings.
    if (
      event.event === 'browser.request' ||
      event.event === 'resources.request'
    )
      return;
    if (event.event === 'run.events') {
      for (const contents of runs.watch.targets(event.data.runId))
        sendTo(contents, event);
    } else {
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
      // The host validates params against the contracts.
      const result = await client.call(method, params as never);
      // Windows share one connection, so the host does not tell the others.
      const change = PageWatch.fromWindow(method, params, result);
      if (change) notify(change, event.sender);
      return result;
    },
  );
  client.onState((state) => {
    // A new connection starts watching nothing.
    if (state.status === 'connected') {
      pages.send();
      runs.send();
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
