import { describe, expect, it } from 'vitest';
import type { HostEvent } from '@ariadne/contracts';
import type { RendererIpc } from './bridge-ipc.ts';
import { createBridge, mayCall, RENDERER_METHODS } from './ipc.ts';

describe('mayCall', () => {
  it('lets app windows call every renderer method', () => {
    for (const method of RENDERER_METHODS)
      expect(mayCall('app', method)).toBe(true);
    expect(mayCall('app', 'files.read')).toBe(false);
    // Only main reads an artifact's HTML, to serve it into its sandbox.
    expect(mayCall('app', 'artifacts.get')).toBe(false);
    // Only main, which sees what the user's own tabs show, adds to history.
    expect(mayCall('app', 'browserHistory.record')).toBe(false);
  });

  it('lets the capture window only add notes, pictures and tasks, list pages and projects and report errors', () => {
    const allowed = RENDERER_METHODS.filter((method) =>
      mayCall('capture', method),
    );
    expect(allowed.toSorted()).toEqual([
      'capture.note',
      'diagnostics.record',
      'files.upload',
      'pages.list',
      'projects.list',
      'tasks.create',
    ]);
    expect(mayCall('capture', 'pages.delete')).toBe(false);
    expect(mayCall('capture', 'ai.localServer')).toBe(false);
  });

  it('refuses every other frame', () => {
    expect(mayCall('other', 'tasks.create')).toBe(false);
  });
});

/** An `ipcRenderer` stand-in that records calls and lets a test send from main. */
function fakeIpc() {
  const listeners = new Map<
    string,
    Set<(event: unknown, ...args: unknown[]) => void>
  >();
  const calls: unknown[][] = [];
  const ipc: RendererIpc = {
    invoke: (...args) => {
      calls.push(['invoke', ...args]);
      return Promise.resolve(undefined);
    },
    send: (...args) => calls.push(['send', ...args]),
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set();
      set.add(listener);
      listeners.set(channel, set);
    },
    off: (channel, listener) => listeners.get(channel)?.delete(listener),
  };
  const fromMain = (channel: string, value?: unknown) => {
    for (const listener of listeners.get(channel) ?? []) listener({}, value);
  };
  return { ipc, calls, listeners, fromMain };
}

describe('createBridge', () => {
  it("joins every feature's part of the bridge", async () => {
    const { ipc, calls } = fakeIpc();
    const bridge = createBridge(ipc);
    await bridge.call('pages.list');
    await bridge.setTheme('dark');
    await bridge.readClip({ id: 't1', mode: 'selection' });
    bridge.watchPages(['a']);
    expect(calls).toEqual([
      ['invoke', 'ariadne:rpc', 'pages.list', undefined],
      ['invoke', 'ariadne:set-theme', 'dark'],
      ['invoke', 'ariadne:browser-clip', { id: 't1', mode: 'selection' }],
      ['send', 'ariadne:watch-pages', ['a']],
    ]);
  });

  it('hands host events to every view from one IPC listener', () => {
    const { ipc, listeners, fromMain } = fakeIpc();
    const bridge = createBridge(ipc);
    const heard: string[] = [];
    const views = Array.from({ length: 12 }, (_, i) =>
      bridge.onHostEvent((event) => heard.push(`${i}:${event.event}`)),
    );
    expect(listeners.get('ariadne:host-event')?.size).toBe(1);
    const event: HostEvent = {
      type: 'event',
      event: 'pages.changed',
      data: { version: 1, trash: false },
    };
    fromMain('ariadne:host-event', event);
    expect(heard).toHaveLength(12);
    for (const stop of views) stop();
    fromMain('ariadne:host-event', event);
    expect(heard).toHaveLength(12);
  });

  it('hands the host state to every view from one IPC listener', () => {
    const { ipc, listeners, fromMain } = fakeIpc();
    const bridge = createBridge(ipc);
    const heard: string[] = [];
    const views = Array.from({ length: 12 }, (_, i) =>
      bridge.onHostState((state) => heard.push(`${i}:${state.status}`)),
    );
    expect(listeners.get('ariadne:host-state')?.size).toBe(1);
    fromMain('ariadne:host-state', { status: 'connected' });
    expect(heard).toHaveLength(12);
    views[3]?.();
    fromMain('ariadne:host-state', { status: 'disconnected' });
    expect(heard).toHaveLength(23);
    expect(heard).not.toContain('3:disconnected');
    for (const stop of views) stop();
    fromMain('ariadne:host-state', { status: 'connected' });
    expect(heard).toHaveLength(23);
  });

  it("stops passing on main's messages once unsubscribed", () => {
    const { ipc, fromMain } = fakeIpc();
    const bridge = createBridge(ipc);
    const themes: unknown[] = [];
    const stop = bridge.onTheme((theme) => themes.push(theme));
    fromMain('ariadne:theme', 'dark');
    stop();
    fromMain('ariadne:theme', 'light');
    expect(themes).toEqual(['dark']);
  });
});
