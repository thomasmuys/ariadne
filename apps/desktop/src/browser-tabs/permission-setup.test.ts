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
/** The page each frame belongs to, for `webContents.fromFrame`. */
const pages = new Map<unknown, WebContents>();
const getSources = vi.fn();
vi.mock('electron', () => ({
  app: { getPath: () => userData },
  ipcMain,
  desktopCapturer: { getSources },
  webContents: { fromFrame: (frame: unknown) => pages.get(frame) },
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
  certificate: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  permission: undefined,
  signIn: undefined,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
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
  const forcefullyCrashRenderer = vi.fn();
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => shown.url,
    isDestroyed: () => false,
    mainFrame,
    forcefullyCrashRenderer,
  }) as unknown as WebContents;
  pages.set(mainFrame, contents);
  const asked: PermissionRequest[] = [];
  const showTab = vi.fn();
  const inCall = vi.fn();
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
    inCall,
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
    shown,
    mainFrame,
    forcefullyCrashRenderer,
    asked,
    showTab,
    inCall,
    windowSent,
    request,
    check,
  };
}

describe('setUpSitePermissions', () => {
  it('tells the tab it is in a call once given the camera or microphone', () => {
    const t = setUp();
    const refused = t.request('media', ['audio']);
    t.asked[0]!.done(false);
    expect(refused).toHaveBeenCalledWith(false);
    expect(t.request('notifications')).not.toHaveBeenCalled();
    t.asked[1]!.done(true);
    expect(t.inCall).not.toHaveBeenCalled();
    t.request('media', ['audio']);
    t.asked[2]!.done(true);
    expect(t.inCall).toHaveBeenCalledWith('tab-1');
  });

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

/** A screen or window as `desktopCapturer` lists it. */
const source = (id: string, name: string) => ({
  id,
  name,
  thumbnail: {
    isEmpty: () => false,
    toJPEG: () => Buffer.from(`jpeg of ${name}`),
  },
});

describe('sharing a screen', () => {
  const sources = [
    source('screen:0:0', 'Entire screen'),
    source('window:7:0', 'Slides'),
  ];

  /**
   * A page's `getDisplayMedia`, as Electron runs it: the permission
   * request, and inside its grant the display media handler.
   */
  function share(t: ReturnType<typeof setUp>) {
    const answered = vi.fn();
    const granted = vi.fn((allowed: boolean) => {
      if (!allowed) return;
      t.permissions.session.display(
        {
          frame: t.mainFrame,
          securityOrigin: 'https://meet.example/',
          videoRequested: true,
          audioRequested: false,
          userGesture: true,
        } as never,
        answered,
      );
    });
    t.permissions.session.request(t.contents, 'display-capture', granted, {
      isMainFrame: true,
      requestingUrl: t.shown.url,
      mediaTypes: ['video'],
    });
    return { granted, answered };
  }

  it('asks on the tab which screen or window to share, every time', async () => {
    getSources.mockResolvedValue(sources);
    const t = setUp();
    const { granted, answered } = share(t);
    expect(granted).toHaveBeenCalledWith(true);
    await vi.waitFor(() => expect(t.asked).toHaveLength(1));
    const asked = t.asked[0]!;
    expect(asked.origin).toBe('https://meet.example');
    expect(asked.check()).toEqual([]);
    expect(asked.share).toEqual([
      {
        id: 'screen:0:0',
        name: 'Entire screen',
        kind: 'screen',
        thumbnail: Buffer.from('jpeg of Entire screen').toString('base64'),
      },
      {
        id: 'window:7:0',
        name: 'Slides',
        kind: 'window',
        thumbnail: Buffer.from('jpeg of Slides').toString('base64'),
      },
    ]);
    // Only a screen the user picked makes the tab a call.
    expect(t.inCall).not.toHaveBeenCalled();
    asked.done(true, 'window:7:0');
    expect(answered).toHaveBeenCalledWith({ video: sources[1] });
    expect(t.inCall).toHaveBeenCalledWith('tab-1');
    // Nothing is remembered: the next share asks again.
    asked.remember([], 'allow');
    share(t);
    await vi.waitFor(() => expect(t.asked).toHaveLength(2));
    expect(t.forcefullyCrashRenderer).not.toHaveBeenCalled();
  });

  it('shares nothing when the user says no or picks what was not offered', async () => {
    getSources.mockResolvedValue(sources);
    const t = setUp();
    const no = share(t);
    await vi.waitFor(() => expect(t.asked).toHaveLength(1));
    const unknown = share(t);
    await vi.waitFor(() => expect(t.asked).toHaveLength(2));
    t.asked[0]!.done(false);
    t.asked[1]!.done(true, 'screen:9:0');
    expect(no.answered).toHaveBeenCalledWith(null);
    expect(unknown.answered).toHaveBeenCalledWith(null);
    expect(t.inCall).not.toHaveBeenCalled();
  });

  it('shares nothing once the page changed while the list was made', async () => {
    getSources.mockResolvedValue(sources);
    const t = setUp();
    const { answered } = share(t);
    // A reload on the same site is a new document, which did not ask.
    t.contents.emit('did-navigate');
    await vi.waitFor(() => expect(answered).toHaveBeenCalledWith(null));
    expect(t.asked).toHaveLength(0);
    expect(t.contents.listenerCount('did-navigate')).toBe(0);
  });

  it('shares nothing when no screen can be listed', async () => {
    const t = setUp();
    getSources.mockResolvedValueOnce([]);
    const empty = share(t);
    await vi.waitFor(() => expect(empty.answered).toHaveBeenCalledWith(null));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getSources.mockRejectedValueOnce(new Error('no screen access'));
    const failed = share(t);
    await vi.waitFor(() => expect(failed.answered).toHaveBeenCalledWith(null));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect(t.asked).toHaveLength(0);
  });

  it('asks only after a click, one list at a time, and answers once', async () => {
    getSources.mockResolvedValue(sources);
    const t = setUp();
    const display = (change: object) => {
      const answered = vi.fn();
      t.permissions.session.display(
        {
          frame: t.mainFrame,
          videoRequested: true,
          userGesture: true,
          ...change,
        } as never,
        answered,
      );
      return answered;
    };
    expect(display({ userGesture: false })).toHaveBeenCalledWith(null);
    expect(display({ frame: null })).toHaveBeenCalledWith(null);
    const first = display({});
    // Asked again before the first list is made: refused.
    expect(display({})).toHaveBeenCalledWith(null);
    await vi.waitFor(() => expect(t.asked).toHaveLength(1));
    t.asked[0]!.done(true, 'screen:0:0');
    // The tab closing after the answer changes nothing.
    t.asked[0]!.done(false);
    expect(first.mock.calls).toEqual([[{ video: sources[0] }]]);
    expect(getSources).toHaveBeenCalledOnce();
  });

  it('refuses agents’ tabs without asking', () => {
    const t = setUp(tab({ byAgent: true }));
    const { granted } = share(t);
    expect(granted).toHaveBeenCalledWith(false);
    const answered = vi.fn();
    t.permissions.session.display(
      { frame: t.mainFrame, videoRequested: true } as never,
      answered,
    );
    expect(answered).toHaveBeenCalledWith(null);
    expect(getSources).not.toHaveBeenCalled();
  });

  it('stops a page that captures the screen without the picker', () => {
    const t = setUp();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // `getUserMedia` with `chromeMediaSource` asks for the same permission
    // but never reaches the display media handler.
    const granted = vi.fn();
    t.permissions.session.request(t.contents, 'display-capture', granted, {
      isMainFrame: true,
      requestingUrl: t.shown.url,
      mediaTypes: ['video'],
    });
    expect(granted).toHaveBeenCalledWith(true);
    expect(t.forcefullyCrashRenderer).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
