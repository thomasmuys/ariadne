import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { AppWindows } from '../app-windows.ts';
import type { BrowserTab } from './browser-state.ts';
import type { PermissionRequest } from './permission-prompts.ts';
import type { WindowTabs } from './window-tabs.ts';

const ipcMain = new EventEmitter();
const userData = mkdtempSync(join(tmpdir(), 'ariadne-permissions-'));
vi.mock('electron', () => ({
  app: { getPath: () => userData },
  ipcMain,
}));

const { setUpSitePermissions } = await import('./permission-setup.ts');
const { WEB_NOTIFICATION_CLICK_CHANNEL, SHOW_BROWSER_CHANNEL } =
  await import('./channels.ts');

const tab = (change: Partial<BrowserTab> = {}): BrowserTab => ({
  id: 'tab-1',
  url: 'https://meet.example/room',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission: undefined,
  ...change,
});

function setUp(shown: BrowserTab = tab()) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sent: [string, unknown][] = [];
  const windows = {
    handle: (channel: string, listener: (...args: unknown[]) => unknown) =>
      handlers.set(channel, listener),
    send: (channel: string, payload: unknown) => sent.push([channel, payload]),
  } as unknown as AppWindows;
  const mainFrame = {};
  const contents = {
    getURL: () => shown.url,
    isDestroyed: () => false,
    mainFrame,
  } as unknown as WebContents;
  const asked: PermissionRequest[] = [];
  const showTab = vi.fn();
  const windowSent: string[] = [];
  const window = {
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { send: (channel: string) => windowSent.push(channel) },
  } as unknown as BrowserWindow;
  const tabs = {
    askPermission: (_id: string, request: PermissionRequest) =>
      asked.push(request),
    showTab,
  } as unknown as WindowTabs;
  const permissions = setUpSitePermissions(windows, (found) =>
    found === contents ? { window, tabs, tab: shown } : undefined,
  );
  const request = (permission: string, mediaTypes?: string[]) => {
    const callback = vi.fn();
    permissions.session.request(contents, permission, callback, {
      isMainFrame: true,
      requestingUrl: shown.url,
      ...(mediaTypes ? { mediaTypes } : {}),
    });
    return callback;
  };
  const check = (permission: string, mediaType?: 'video' | 'audio') =>
    permissions.session.check(contents, permission, {
      isMainFrame: true,
      ...(mediaType ? { mediaType } : {}),
    });
  return {
    permissions,
    handlers,
    sent,
    contents,
    mainFrame,
    asked,
    showTab,
    windowSent,
    request,
    check,
  };
}

describe('setUpSitePermissions', () => {
  it('asks on the tab, remembers the answer and tells every window', () => {
    const t = setUp();
    expect(t.request('fullscreen')).toHaveBeenCalledWith(true);
    expect(t.request('usb')).toHaveBeenCalledWith(false);
    // A late request from the page the tab left is refused, not asked.
    const late = vi.fn();
    t.permissions.session.request(t.contents, 'notifications', late, {
      isMainFrame: true,
      requestingUrl: 'https://old.example/',
    });
    expect(late).toHaveBeenCalledWith(false);
    const callback = t.request('media', ['video', 'audio']);
    expect(callback).not.toHaveBeenCalled();
    const [asked] = t.asked;
    expect(asked?.origin).toBe('https://meet.example');
    expect(asked?.check()).toEqual(['camera', 'microphone']);
    asked!.remember(['camera', 'microphone'], 'allow');
    asked!.done(true);
    expect(callback).toHaveBeenCalledWith(true);
    // Answered: no question the next time, and checks say so.
    expect(t.request('media', ['video'])).toHaveBeenCalledWith(true);
    expect(t.asked).toHaveLength(1);
    expect(t.check('media', 'audio')).toBe(true);
    expect(t.sent.at(-1)?.[1]).toMatchObject({
      sites: [{ profile: 'personal', origin: 'https://meet.example' }],
    });
    // Settings resets it: the page asks again.
    t.handlers.get('ariadne:site-permission-action')!(
      {},
      { type: 'reset', profile: 'personal', origin: 'https://meet.example' },
    );
    t.request('media', ['video']);
    expect(t.asked).toHaveLength(2);
    expect(t.check('clipboard-read')).toBe(false);
  });

  it('refuses agents’ tabs everything they would be asked', () => {
    const t = setUp(tab({ byAgent: true }));
    expect(t.request('notifications')).toHaveBeenCalledWith(false);
    expect(t.check('notifications')).toBe(false);
    expect(t.check('fullscreen')).toBe(true);
    expect(t.asked).toHaveLength(0);
  });

  it('brings a notification’s tab forward only for a site allowed to notify', () => {
    const t = setUp();
    const click = (frame: unknown) =>
      ipcMain.emit(WEB_NOTIFICATION_CLICK_CHANNEL, {
        sender: t.contents,
        senderFrame: frame,
      });
    click(t.mainFrame);
    expect(t.showTab).not.toHaveBeenCalled();
    t.request('notifications');
    t.asked[0]!.remember(['notifications'], 'allow');
    // A frame inside the page can't do it.
    click({});
    expect(t.showTab).not.toHaveBeenCalled();
    click(t.mainFrame);
    expect(t.showTab).toHaveBeenCalledWith('tab-1');
    expect(t.windowSent).toEqual([SHOW_BROWSER_CHANNEL]);
    // At most once a second.
    click(t.mainFrame);
    expect(t.showTab).toHaveBeenCalledTimes(1);
    ipcMain.removeAllListeners();
  });
});
