import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';

const appEvents = new Map<string, (...args: unknown[]) => void>();
let ready = true;
vi.mock('electron', () => ({
  app: {
    isReady: () => ready,
    on: (name: string, listener: (...args: unknown[]) => void) =>
      appEvents.set(name, listener),
  },
}));

const {
  handleLaunchLinks,
  linksFromArgs,
  MAX_LAUNCH_LINKS,
  outsideLinkOpener,
} = await import('./outside-links.ts');
const { SHOW_BROWSER_CHANNEL } = await import('./channels.ts');
const { MAX_ADDRESS_LENGTH } = await import('./browser-state.ts');

beforeEach(() => {
  appEvents.clear();
  ready = true;
});

describe('links in a launch command line', () => {
  it('takes http and https links and skips switches and other words', () => {
    expect(
      linksFromArgs([
        'C:\\Program Files\\Ariadne\\ariadne.exe',
        '--allow-file-access-from-files',
        '--',
        'https://example.com/a b',
        'HTTP://Example.com',
        'file:///C:/secret.html',
        'javascript:alert(1)',
        'https://',
        'mailto:me@example.com',
      ]),
    ).toEqual(['https://example.com/a%20b', 'http://example.com/']);
  });

  it('never takes a switch that looks like a link, and caps what it takes', () => {
    expect(linksFromArgs(['--gpu-launcher=https://x.example'])).toEqual([]);
    expect(
      linksFromArgs([`https://example.com/${'a'.repeat(MAX_ADDRESS_LENGTH)}`]),
    ).toEqual([]);
    const many = Array.from({ length: 50 }, (_, i) => `https://e.example/${i}`);
    expect(linksFromArgs(many)).toHaveLength(MAX_LAUNCH_LINKS);
  });
});

function fakeWindow({ loading = false, minimized = false } = {}) {
  const calls: string[] = [];
  const sent: string[] = [];
  let onLoad: (() => void) | undefined;
  const window = {
    isMinimized: () => minimized,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
    webContents: {
      isDestroyed: () => false,
      isLoadingMainFrame: () => loading,
      getURL: () => (loading ? '' : 'file:///index.html'),
      send: (channel: string) => sent.push(channel),
      once: (_name: string, listener: () => void) => (onLoad = listener),
      on: () => undefined,
      off: () => undefined,
    },
  } as unknown as BrowserWindow;
  return { window, calls, sent, load: () => onLoad?.() };
}

/**
 * A window's tabs: the active tab is the one opened last, as in the real
 * list, starting with one in `profile` (none when undefined).
 */
function windowTabs(profile: string | undefined, acts: unknown[] = []) {
  let active = profile;
  return {
    state: () => ({
      tabs: active ? [{ id: 't', profile: active }] : [],
      activeId: active ? 't' : undefined,
    }),
    act: (action: { profile?: string }) => {
      acts.push(action);
      active = action.profile;
    },
  } as never;
}

describe('opening links from other apps', () => {
  it('opens links no rule covers in the default profile in a window with no tabs, and never in agents’ own', () => {
    const w = fakeWindow();
    for (const [start, expected] of [
      [undefined, 'personal'],
      ['agent', 'personal'],
    ] as const) {
      const acts: unknown[] = [];
      outsideLinkOpener(
        { focusedOrFirst: () => w.window, create: () => w.window },
        () => windowTabs(start, acts),
        () => ({ profileForLink: () => undefined }),
      )(['https://b.example/']);
      expect(acts).toEqual([
        { type: 'open', text: 'https://b.example/', profile: expected },
      ]);
    }
  });

  it('opens each link in a new tab, in its site rule’s profile, shows the browser and brings the window forward', () => {
    const w = fakeWindow({ minimized: true });
    const acts: unknown[] = [];
    const open = outsideLinkOpener(
      { focusedOrFirst: () => w.window, create: () => w.window },
      () => windowTabs('p-home', acts),
      () => ({
        profileForLink: (link) =>
          link.includes('a.example') ? 'p-work' : undefined,
      }),
    );
    open(['https://a.example/', 'https://b.example/']);
    // b.example has no rule: the profile used before the click, not a.example's.
    expect(acts).toEqual([
      { type: 'open', text: 'https://a.example/', profile: 'p-work' },
      { type: 'open', text: 'https://b.example/', profile: 'p-home' },
    ]);
    expect(w.sent).toEqual([SHOW_BROWSER_CHANNEL]);
    expect(w.calls).toEqual(['restore', 'show', 'focus']);
  });

  it('makes a window when none is open and shows the browser once it loads', () => {
    const w = fakeWindow({ loading: true });
    const create = vi.fn(() => w.window);
    const open = outsideLinkOpener(
      { focusedOrFirst: () => undefined, create },
      () => windowTabs(undefined),
      () => ({ profileForLink: () => undefined }),
    );
    open(['https://a.example/']);
    expect(create).toHaveBeenCalledOnce();
    expect(w.sent).toEqual([]);
    w.load();
    expect(w.sent).toEqual([SHOW_BROWSER_CHANNEL]);
  });

  it('still brings the window forward when it holds all the tabs it may', () => {
    const w = fakeWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const open = outsideLinkOpener(
      { focusedOrFirst: () => w.window, create: () => w.window },
      () =>
        ({
          state: () => ({ tabs: [], activeId: undefined }),
          act: () => {
            throw new Error('Close a tab first');
          },
        }) as never,
      () => ({ profileForLink: () => undefined }),
    );
    open(['https://a.example/']);
    expect(w.sent).toEqual([]);
    expect(w.calls).toEqual(['show', 'focus']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('launches', () => {
  function setUp() {
    const opened: string[][] = [];
    const focus = vi.fn(() => true);
    const create = vi.fn();
    const start = handleLaunchLinks({
      focus,
      create,
      open: (links) => opened.push([...links]),
    });
    const second = (argv: string[]) =>
      appEvents.get('second-instance')!({}, argv, 'C:\\');
    const openUrl = (url: string) =>
      appEvents.get('open-url')!({ preventDefault: () => undefined }, url);
    return { opened, focus, create, start, second, openUrl };
  }

  it('opens a second launch’s links, and only focuses for one without', () => {
    const t = setUp();
    t.start();
    t.second(['ariadne.exe', '--', 'https://a.example/']);
    expect(t.opened.at(-1)).toEqual(['https://a.example/']);
    expect(t.focus).not.toHaveBeenCalled();
    t.second(['ariadne.exe']);
    expect(t.focus).toHaveBeenCalledOnce();
  });

  it('stays in the tray when Windows starts it again at sign-in', () => {
    const t = setUp();
    t.start();
    t.second(['ariadne.exe', '--background']);
    expect(t.focus).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
  });

  it('keeps links that arrive before the first window and opens them with it', () => {
    ready = false;
    const t = setUp();
    t.openUrl('https://mac.example/');
    t.second(['ariadne.exe', 'https://early.example/']);
    expect(t.opened).toEqual([]);
    t.start();
    expect(t.opened).toEqual([
      ['https://mac.example/', 'https://early.example/'],
    ]);
    t.openUrl('https://later.example/');
    expect(t.opened.at(-1)).toEqual(['https://later.example/']);
  });
});
