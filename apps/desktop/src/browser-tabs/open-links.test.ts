import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';

const dataDir = mkdtempSync(join(tmpdir(), 'open-links-'));
const opened: string[] = [];
const windowOf = new Map<unknown, unknown>();
vi.mock('electron', () => ({
  app: { getPath: () => dataDir },
  BrowserWindow: { fromWebContents: (sender: unknown) => windowOf.get(sender) },
  shell: {
    openExternal: (url: string) => {
      opened.push(url);
      return Promise.resolve();
    },
  },
}));

const { handleOpenLinks } = await import('./open-links.ts');
const {
  GET_LINK_TARGET_CHANNEL,
  LINK_TARGET_CHANNEL,
  OPEN_WEB_LINK_CHANNEL,
  SET_LINK_TARGET_CHANNEL,
  SHOW_BROWSER_CHANNEL,
} = await import('./channels.ts');
const { MAX_ADDRESS_LENGTH } = await import('./browser-state.ts');

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

type Handler = (event: { sender: unknown }, value?: unknown) => unknown;

function setUp({ full = false } = {}) {
  const handlers = new Map<string, Handler>();
  const broadcast: unknown[][] = [];
  const windows = {
    handle: (channel: string, handler: Handler) =>
      handlers.set(channel, handler),
    send: (...args: unknown[]) => broadcast.push(args),
  };
  const shown: string[] = [];
  const acts: unknown[] = [];
  let destroyed = false;
  const sender = { send: (channel: string) => shown.push(channel) };
  const window = {
    isDestroyed: () => destroyed,
    webContents: sender,
  } as unknown as BrowserWindow;
  windowOf.set(sender, window);
  const tabs = {
    act(action: unknown) {
      if (full) throw new Error('Close a tab first');
      acts.push(action);
    },
  };
  const openLink = handleOpenLinks(windows as never, () => tabs as never);
  const call = (channel: string, value?: unknown) =>
    handlers.get(channel)!({ sender }, value);
  return {
    openLink,
    window,
    call,
    shown,
    acts,
    broadcast,
    destroy: () => (destroyed = true),
  };
}

beforeEach(() => {
  opened.length = 0;
});

describe('opening web links from Ariadne', () => {
  it('opens a link in a new tab and shows the browser by default', () => {
    const t = setUp();
    expect(t.call(GET_LINK_TARGET_CHANNEL)).toBe('ariadne');
    t.call(OPEN_WEB_LINK_CHANNEL, 'https://example.com/a');
    expect(t.acts).toEqual([{ type: 'open', text: 'https://example.com/a' }]);
    expect(t.shown).toEqual([SHOW_BROWSER_CHANNEL]);
    expect(opened).toEqual([]);
  });

  it('opens an odd form as the address it is, never as a search', () => {
    const t = setUp();
    t.openLink(t.window, 'http:example.com');
    expect(t.acts).toEqual([{ type: 'open', text: 'http://example.com/' }]);
  });

  it('sends a link too long for the address bar to the system browser', () => {
    const t = setUp();
    const long = `https://example.com/?q=${'x'.repeat(MAX_ADDRESS_LENGTH)}`;
    t.openLink(t.window, long);
    expect(t.acts).toEqual([]);
    expect(opened).toEqual([long]);
  });

  it('still opens the link when the window holds all its tabs', () => {
    const t = setUp({ full: true });
    t.openLink(t.window, 'https://example.com/a');
    expect(opened).toEqual(['https://example.com/a']);
    expect(t.shown).toEqual([]);
  });

  it('opens in the system browser once the window is gone', () => {
    const t = setUp();
    t.destroy();
    t.openLink(t.window, 'https://example.com/a');
    expect(opened).toEqual(['https://example.com/a']);
  });

  it('opens nothing that is not a web link', () => {
    const t = setUp();
    t.openLink(t.window, 'file:///etc/passwd');
    t.openLink(t.window, 'javascript:alert(1)');
    expect(t.acts).toEqual([]);
    expect(opened).toEqual([]);
    for (const value of [
      undefined,
      1,
      'mailto:a@example.com',
      'x'.repeat(70_000),
    ]) {
      expect(() => t.call(OPEN_WEB_LINK_CHANNEL, value)).toThrow(
        'Only web links can be opened',
      );
    }
  });

  it('sends links to the system browser once the user chose it, and tells every window', () => {
    const t = setUp();
    expect(() => t.call(SET_LINK_TARGET_CHANNEL, 'edge')).toThrow();
    t.call(SET_LINK_TARGET_CHANNEL, 'system');
    expect(t.broadcast).toEqual([[LINK_TARGET_CHANNEL, 'system']]);
    expect(t.call(GET_LINK_TARGET_CHANNEL)).toBe('system');
    t.call(OPEN_WEB_LINK_CHANNEL, 'https://example.com/b');
    expect(opened).toEqual(['https://example.com/b']);
    expect(t.acts).toEqual([]);
    expect(t.shown).toEqual([]);
    t.call(SET_LINK_TARGET_CHANNEL, 'ariadne');
  });
});
