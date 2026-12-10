import { EventEmitter } from 'node:events';
import type { BrowserWindow, WebContents, WebContentsView } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from './browser-state.ts';
import { AGENT_PROFILE_ID, AGENT_TABS_PROFILE } from './profiles.ts';
import { WindowTabs } from './window-tabs.ts';
import { ZoomStore } from './zoom.ts';

const mac = process.platform === 'darwin';
const BOUNDS = { x: 240, y: 80, width: 800, height: 600 };

/** Stands in for a tab's `webContents`: records calls, emits events. */
class FakeContents extends EventEmitter {
  url = '';
  destroyed = false;
  loads: string[] = [];
  calls: string[] = [];
  openHandler:
    | ((details: { url: string; disposition: string }) => { action: string })
    | undefined;
  history = { back: false, forward: false };
  readonly navigationHistory = {
    canGoBack: () => this.history.back,
    canGoForward: () => this.history.forward,
    goBack: () => this.calls.push('back'),
    goForward: () => this.calls.push('forward'),
    getActiveIndex: () => 0,
    getEntryAtIndex: () => ({ url: this.url, title: this.entryTitle }),
  };
  /** The current history entry's title: empty until the page gives one. */
  entryTitle = '';
  loadURL(url: string) {
    this.loads.push(url);
    return Promise.resolve();
  }
  getURL = () => this.url;
  focus = () => this.calls.push('focus');
  sent: { type: string; keyCode: string; modifiers: string[] }[] = [];
  sendInputEvent(input: {
    type: string;
    keyCode: string;
    modifiers: string[];
  }) {
    this.sent.push(input);
  }
  reload = () => this.calls.push('reload');
  stop = () => this.calls.push('stop');
  close = () => {
    this.destroyed = true;
    this.calls.push('close');
  };
  isDestroyed = () => this.destroyed;
  /** What the page's isolated world gives back for a script. */
  scriptAnswer: Promise<unknown> = Promise.resolve(undefined);
  scripts: { world: number; code: string }[] = [];
  executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]) {
    this.scripts.push(...scripts.map(({ code }) => ({ world, code })));
    return this.scriptAnswer;
  }
  setWindowOpenHandler(handler: FakeContents['openHandler']) {
    this.openHandler = handler;
  }
  finds: { text: string; forward: boolean; findNext: boolean }[] = [];
  findInPage(text: string, options: { forward: boolean; findNext: boolean }) {
    this.finds.push({ text, ...options });
    return this.finds.length;
  }
  stopFindInPage = (action: string) => this.calls.push(`stop-find:${action}`);
  zoomFactor = 1;
  setZoomFactor(factor: number) {
    this.zoomFactor = factor;
  }
}

class FakeView {
  readonly webContents = new FakeContents();
  readonly profile: string;
  constructor(profile: string) {
    this.profile = profile;
  }
  visible = true;
  bounds: unknown;
  setVisible(visible: boolean) {
    this.visible = visible;
  }
  setBounds(bounds: unknown) {
    this.bounds = bounds;
  }
}

function setUp(agentProfile?: string) {
  const views: FakeView[] = [];
  const windowContents = new FakeContents();
  const children = new Set<FakeView>();
  const window = {
    webContents: windowContents,
    isDestroyed: () => false,
    contentView: {
      addChildView: (view: FakeView) => children.add(view),
      removeChildView: (view: FakeView) => children.delete(view),
    },
  };
  let state: BrowserState | undefined;
  let time = 0;
  const focusAddress = vi.fn();
  const openFind = vi.fn();
  const stepWindow = vi.fn();
  const pages: [string, string, boolean][] = [];
  const zoom = new ZoomStore({ saved: undefined, save: vi.fn() });
  const tabs = new WindowTabs({
    // The fakes stand in for the few parts of Electron's types used here.
    window: window as unknown as BrowserWindow,
    createView: (profile) => {
      const view = new FakeView(profile);
      views.push(view);
      return view as unknown as WebContentsView;
    },
    send: (next) => (state = next),
    focusAddress,
    openFind,
    stepWindow,
    zoom,
    onPage: (tab, navigated) => pages.push([tab.url, tab.title, navigated]),
    now: () => time,
    ...(agentProfile ? { agentProfile } : {}),
  });
  const key = (target: FakeContents, k: string, mods: object = {}) => {
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    target.emit('before-input-event', event, {
      type: 'keyDown',
      key: k,
      control: false,
      meta: false,
      alt: false,
      shift: false,
      ...mods,
    });
    return event.prevented;
  };
  return {
    tabs,
    views,
    children,
    windowContents,
    focusAddress,
    openFind,
    stepWindow,
    zoom,
    pages,
    state: () => state!,
    tick: (ms: number) => (time += ms),
    key,
    command: mac ? { meta: true } : { control: true },
  };
}

describe('WindowTabs', () => {
  it('loads a typed address in a hidden view, shown once placed', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    expect(t.views[0]!.webContents.calls).not.toContain('focus');
    expect(t.views).toHaveLength(1);
    const [view] = t.views;
    expect(view!.webContents.loads).toEqual(['https://example.com/']);
    expect(view!.visible).toBe(false);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    expect(view!.visible).toBe(true);
    expect(view!.bounds).toEqual(BOUNDS);
  });

  it('puts focus in the page an address was typed for', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'example.com' });
    expect(t.views[0]!.webContents.calls).toContain('focus');
  });

  it('opens a new tab without a page until an address is typed', () => {
    const t = setUp();
    t.tabs.act({ type: 'open' });
    expect(t.views).toHaveLength(0);
    expect(t.state().tabs[0]?.url).toBe('');
  });

  it('hides the page while covered or when it did not load', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'example.com' });
    const view = t.views[0]!;
    t.tabs.act({ type: 'layout', shown: true });
    expect(view.visible).toBe(false);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    view.webContents.emit(
      'did-fail-load',
      {},
      -105,
      'ERR_NAME_NOT_RESOLVED',
      '',
      true,
    );
    expect(view.visible).toBe(false);
    expect(t.state().tabs[0]?.error).toBe('ERR_NAME_NOT_RESOLVED');
    view.webContents.emit('did-start-loading');
    expect(view.visible).toBe(true);
  });

  it('ignores a load cut short by another', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    t.views[0]!.webContents.emit(
      'did-fail-load',
      {},
      -3,
      'ERR_ABORTED',
      '',
      true,
    );
    expect(t.state().tabs[0]?.error).toBeUndefined();
  });

  it('follows the page: address, title and history', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    const contents = t.views[0]!.webContents;
    contents.url = 'https://example.com/next';
    contents.history.back = true;
    contents.emit('did-navigate');
    contents.emit('page-title-updated', {}, 'x'.repeat(2000));
    const [tab] = t.state().tabs;
    expect(tab?.url).toBe('https://example.com/next');
    expect(tab?.canGoBack).toBe(true);
    expect(tab?.title).toHaveLength(500);
    t.tabs.act({ type: 'back', id: tab!.id });
    t.tabs.act({ type: 'forward', id: tab!.id });
    expect(
      contents.calls.filter((c) => c === 'back' || c === 'forward'),
    ).toEqual(['back']);
  });

  it('tells what each page shows for history: new pages, then their titles', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    const contents = t.views[0]!.webContents;
    contents.url = 'https://example.com/';
    contents.emit('did-navigate');
    contents.emit('page-title-updated', {}, 'Example');
    contents.url = 'https://example.com/#part';
    contents.emit('did-navigate-in-page', {}, contents.url, true);
    contents.emit('did-navigate-in-page', {}, 'https://ads.example/', false);
    contents.url = 'https://example.com/next';
    contents.emit('did-navigate');
    // Reload or Back reuses an entry that has its title, and gets no new one.
    contents.entryTitle = 'Next';
    contents.emit('did-navigate');
    expect(t.pages).toEqual([
      ['https://example.com/', '', true],
      ['https://example.com/', 'Example', false],
      ['https://example.com/#part', 'Example', true],
      // The page before's title is not the new page's.
      ['https://example.com/next', '', true],
      ['https://example.com/next', 'Next', true],
    ]);
    expect(t.state().tabs[0]?.title).toBe('Next');
  });

  it('only lets pages go to web addresses', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    const contents = t.views[0]!.webContents;
    const go = (url: string) => {
      let prevented = false;
      contents.emit('will-navigate', {
        url,
        preventDefault: () => (prevented = true),
      });
      return prevented;
    };
    expect(go('file:///etc/passwd')).toBe(true);
    expect(go('ariadne-file://x')).toBe(true);
    expect(go('https://example.org/')).toBe(false);
  });

  it('opens a page’s new windows as tabs, one a second, only from the page shown', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'example.com' });
    const opener = t.views[0]!.webContents;
    const long = `https://example.com/?q=${'a'.repeat(3000)}`;
    const open = (url: string) =>
      opener.openHandler!({ url, disposition: 'foreground-tab' });
    expect(open(long)).toEqual({ action: 'deny' });
    expect(t.views[1]!.webContents.loads).toEqual([long]);
    open('https://example.com/again');
    expect(t.views).toHaveLength(2);
    t.tick(1000);
    open('file:///etc/passwd');
    expect(t.views).toHaveLength(2);
    // The new tab shows now, so its opener may not open more.
    open('https://example.com/later');
    expect(t.views).toHaveLength(2);
  });

  it('finds the tab a page belongs to, and drops tabs that only downloaded', async () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'example.com' });
    const opener = t.views[0]!.webContents;
    opener.url = 'https://example.com/';
    const [mine] = t.state().tabs;
    const asContents = (fake: unknown) => fake as WebContents;
    expect(t.tabs.tabOf(asContents(opener))?.id).toBe(mine!.id);
    expect(t.tabs.tabOf(asContents(new FakeContents()))).toBeUndefined();
    // A page with a page stays.
    t.tabs.closeIfBlank(mine!.id);
    expect(t.state().tabs).toHaveLength(1);
    // A link to a new tab that turned out to be a file: the tab closes.
    opener.openHandler!({
      url: 'https://example.com/file.zip',
      disposition: 'foreground-tab',
    });
    const opened = t.state().tabs[1]!;
    expect(t.tabs.tabOf(asContents(t.views[1]!.webContents))?.id).toBe(
      opened.id,
    );
    t.tabs.closeIfBlank(opened.id);
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([mine!.id]);
    // A page in an agent's tab opens agents' tabs, which can't download.
    // Closed below before it loads, which ends the wait with an error.
    const opening = t.tabs
      .openForAgent('https://agent.example/', 10)
      .catch(() => undefined);
    const agentTab = t.state().tabs.find((tab) => tab.byAgent)!;
    t.tabs.act({ type: 'select', id: agentTab.id });
    const agentPage = t.views.at(-1)!.webContents;
    t.tick(5000);
    agentPage.openHandler!({
      url: 'https://agent.example/file.zip',
      disposition: 'foreground-tab',
    });
    expect(t.tabs.tabOf(asContents(t.views.at(-1)!.webContents))).toMatchObject(
      { byAgent: true, url: 'https://agent.example/file.zip' },
    );
    for (const tab of t.state().tabs.filter((each) => each.byAgent)) {
      t.tabs.act({ type: 'close', id: tab.id });
    }
    await opening;
    // A file typed into a new tab: the tab stays, empty again.
    t.tabs.act({ type: 'open', text: 'example.com/file.zip' });
    const typed = t.state().tabs[1]!;
    expect(typed.url).toBe('https://example.com/file.zip');
    t.tabs.closeIfBlank(typed.id);
    expect(t.state().tabs[1]).toMatchObject({ id: typed.id, url: '' });
  });

  it('opens new tabs in the profile of the tab showing, or the one asked for', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.act({ type: 'open', text: 'b.example', profile: 'p-studio' });
    t.tabs.act({ type: 'open', text: 'c.example' });
    expect(t.views.map((view) => view.profile)).toEqual([
      'personal',
      'p-studio',
      'p-studio',
    ]);
    // A page's new window signs in where its opener is signed in.
    t.views[2]!.webContents.openHandler!({
      url: 'https://login.example/',
      disposition: 'foreground-tab',
    });
    expect(t.views[3]!.profile).toBe('p-studio');
    expect(t.state().tabs.map((tab) => tab.profile)).toEqual([
      'personal',
      'p-studio',
      'p-studio',
      'p-studio',
    ]);
  });

  it("closes a deleted profile's tabs and pages", () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.act({ type: 'open', text: 'b.example', profile: 'p-studio' });
    t.tabs.act({ type: 'open', profile: 'p-studio' });
    t.tabs.closeProfile('p-studio');
    expect(t.state().tabs.map((tab) => tab.profile)).toEqual(['personal']);
    expect(t.views[1]!.webContents.destroyed).toBe(true);
    expect(t.views[0]!.visible).toBe(true);
  });

  it('reads shortcuts in pages and, while the browser shows, in the window', () => {
    const t = setUp();
    expect(t.key(t.windowContents, 't', t.command)).toBe(false);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    expect(t.key(t.windowContents, 't', t.command)).toBe(true);
    expect(t.state().tabs).toHaveLength(1);
    expect(t.focusAddress).toHaveBeenCalled();
    t.tabs.act({
      type: 'navigate',
      id: t.state().activeId!,
      text: 'example.com',
    });
    expect(t.key(t.views[0]!.webContents, 'w', t.command)).toBe(true);
    expect(t.state().tabs).toHaveLength(0);
    expect(t.views[0]!.webContents.calls).toContain('close');
    // With no tab left, Ctrl+W closes the window as usual.
    expect(t.key(t.windowContents, 'w', t.command)).toBe(false);
  });

  it('steps through the tab’s pages, then through the window’s places', () => {
    const t = setUp();
    const back = (target: FakeContents) =>
      mac
        ? t.key(target, '[', { meta: true })
        : t.key(target, 'ArrowLeft', { alt: true });
    const forward = (target: FakeContents) =>
      mac
        ? t.key(target, ']', { meta: true })
        : t.key(target, 'ArrowRight', { alt: true });
    // Hidden, the browser leaves the keys to the window.
    expect(back(t.windowContents)).toBe(false);
    expect(t.tabs.stepHistory('back')).toBe(false);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    // No tab yet: the window steps.
    expect(back(t.windowContents)).toBe(true);
    expect(t.stepWindow).toHaveBeenLastCalledWith('back');
    t.tabs.act({ type: 'open', text: 'a.example' });
    const page = t.views[0]!.webContents;
    page.history = { back: true, forward: false };
    expect(back(page)).toBe(true);
    expect(page.calls).toContain('back');
    expect(t.stepWindow).toHaveBeenCalledTimes(1);
    expect(forward(page)).toBe(true);
    expect(page.calls).not.toContain('forward');
    expect(t.stepWindow).toHaveBeenLastCalledWith('forward');
    // A held key leaves the tab once, not once per repeat.
    const held = mac
      ? { meta: true, isAutoRepeat: true }
      : { alt: true, isAutoRepeat: true };
    expect(t.key(page, mac ? ']' : 'ArrowRight', held)).toBe(true);
    expect(t.stepWindow).toHaveBeenCalledTimes(2);
    // The mouse's buttons ask the tab first too.
    expect(t.tabs.stepHistory('back')).toBe(true);
    expect(t.tabs.stepHistory('forward')).toBe(false);
  });

  describe('find in page', () => {
    const found = (contents: FakeContents, requestId: number, matches = 3) =>
      contents.emit(
        'found-in-page',
        {},
        { requestId, activeMatchOrdinal: 1, matches, finalUpdate: true },
      );

    it('opens the find bar with Ctrl+F in a page or the window', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open' });
      // A tab without a page has nothing to find in.
      expect(t.key(t.windowContents, 'f', t.command)).toBe(true);
      expect(t.openFind).not.toHaveBeenCalled();
      t.tabs.act({ type: 'navigate', id: t.state().activeId!, text: 'a.com' });
      expect(t.key(t.views[0]!.webContents, 'f', t.command)).toBe(true);
      expect(t.openFind).toHaveBeenCalledTimes(1);
      expect(t.windowContents.calls).toContain('focus');
      expect(t.key(t.windowContents, 'f', t.command)).toBe(true);
      expect(t.openFind).toHaveBeenCalledTimes(2);
    });

    it('finds and steps, and shows only the latest find', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'a.com' });
      const id = t.state().activeId!;
      const page = t.views[0]!.webContents;
      const find = { type: 'find', id, forward: true, again: false } as const;
      t.tabs.act({ ...find, text: 'wo' });
      t.tabs.act({ ...find, text: 'word' });
      t.tabs.act({ ...find, text: 'word', forward: false, again: true });
      expect(page.finds).toEqual([
        { text: 'wo', forward: true, findNext: true },
        { text: 'word', forward: true, findNext: true },
        { text: 'word', forward: false, findNext: false },
      ]);
      // An answer to an older find is dropped.
      found(page, 1, 9);
      expect(t.state().tabs[0]?.found).toBeUndefined();
      found(page, 3);
      expect(t.state().tabs[0]?.found).toEqual({
        text: 'word',
        active: 1,
        matches: 3,
      });
      // A new document ends the find.
      page.url = 'https://a.com/next';
      page.emit('did-navigate');
      expect(t.state().tabs[0]?.found).toBeUndefined();
      found(page, 3);
      expect(t.state().tabs[0]?.found).toBeUndefined();
    });

    it('stops a find and gives the page the keyboard when asked', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'a.com' });
      const id = t.state().activeId!;
      const page = t.views[0]!.webContents;
      page.calls.length = 0;
      t.tabs.act({ type: 'find', id, text: 'a', forward: true, again: false });
      found(page, 1);
      t.tabs.act({ type: 'stop-find', id, focusPage: false });
      expect(page.calls).toEqual(['stop-find:keepSelection']);
      expect(t.state().tabs[0]?.found).toBeUndefined();
      // A late answer to the stopped find shows nothing.
      found(page, 1);
      expect(t.state().tabs[0]?.found).toBeUndefined();
      t.tabs.act({ type: 'stop-find', id, focusPage: true });
      expect(page.calls).toContain('focus');
    });
  });

  describe('zoom', () => {
    it('zooms a site in its profile, in every tab showing it', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'a.com' });
      t.tabs.act({ type: 'open', text: 'b.com' });
      t.tabs.act({ type: 'open', text: 'a.com/other' });
      t.tabs.act({ type: 'open', text: 'a.com', profile: 'p-work' });
      t.tabs.act({ type: 'select', id: t.state().tabs[0]!.id });
      const [a, b, other, work] = t.views.map((view) => view.webContents);
      expect(t.key(a!, '=', t.command)).toBe(true);
      expect(t.key(t.windowContents, '+', { ...t.command, shift: true })).toBe(
        true,
      );
      expect(a!.zoomFactor).toBe(1.25);
      expect(other!.zoomFactor).toBe(1.25);
      expect(b!.zoomFactor).toBe(1);
      expect(work!.zoomFactor).toBe(1);
      expect(t.state().tabs.map((tab) => tab.zoom)).toEqual([
        125, 100, 125, 100,
      ]);
      expect(t.zoom.get('personal', 'a.com')).toBe(1.25);
      expect(t.key(a!, '-', t.command)).toBe(true);
      expect(a!.zoomFactor).toBe(1.1);
      t.tabs.act({ type: 'zoom', id: t.state().activeId!, change: 'reset' });
      expect(t.state().tabs[0]?.zoom).toBe(100);
      expect(t.zoom.get('personal', 'a.com')).toBe(1);
    });

    it('gives a page its site’s zoom when it loads, and follows Ctrl+wheel', () => {
      const t = setUp();
      t.zoom.set('personal', 'b.com', 1.5);
      t.tabs.act({ type: 'open', text: 'a.com' });
      const page = t.views[0]!.webContents;
      page.url = 'https://b.com/';
      page.emit('did-navigate');
      expect(page.zoomFactor).toBe(1.5);
      expect(t.state().tabs[0]?.zoom).toBe(150);
      page.emit('zoom-changed', {}, 'out');
      expect(page.zoomFactor).toBe(1.25);
      page.url = 'https://a.com/';
      page.emit('did-navigate');
      expect(page.zoomFactor).toBe(1);
      expect(t.state().tabs[0]?.zoom).toBe(100);
    });

    it('leaves a tab without a page alone, and stops following when disposed', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open' });
      expect(t.key(t.windowContents, '=', t.command)).toBe(true);
      expect(t.state().tabs[0]?.zoom).toBe(100);
      t.tabs.act({ type: 'navigate', id: t.state().activeId!, text: 'a.com' });
      t.tabs.dispose();
      t.zoom.set('personal', 'a.com', 2);
      expect(t.views[0]!.webContents.zoomFactor).toBe(1);
    });
  });

  it("passes the window's command keys from a page to the window", () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    const page = t.views[0]!.webContents;
    const modifiers = [mac ? 'meta' : 'control'];
    expect(t.key(page, 'k', t.command)).toBe(true);
    expect(t.windowContents.calls).toEqual(['focus']);
    expect(t.windowContents.sent).toEqual([
      { type: 'keyDown', keyCode: 'K', modifiers },
      { type: 'keyUp', keyCode: 'K', modifiers },
    ]);
    // Hiding the sidebar keeps the keyboard in the page.
    t.windowContents.calls = [];
    t.windowContents.sent = [];
    expect(t.key(page, '\\', t.command)).toBe(true);
    expect(t.windowContents.calls).toEqual([]);
    expect(t.windowContents.sent.map((e) => e.keyCode)).toEqual(['\\', '\\']);
    // A held key goes once; other keys stay with the page.
    t.windowContents.sent = [];
    expect(t.key(page, 'j', { ...t.command, isAutoRepeat: true })).toBe(true);
    expect(t.key(page, 'k')).toBe(false);
    expect(t.key(page, 'b', t.command)).toBe(false);
    expect(t.windowContents.sent).toEqual([]);
    // Nothing goes to a window that is closing.
    t.windowContents.destroyed = true;
    expect(t.key(page, 'k', t.command)).toBe(true);
    expect(t.windowContents.sent).toEqual([]);
    t.windowContents.destroyed = false;
    // Not while the window shows another view.
    t.tabs.act({ type: 'layout', shown: false });
    expect(t.key(page, 'k', t.command)).toBe(false);
  });

  it('closes every page with the window', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.act({ type: 'open', text: 'b.example' });
    t.tabs.dispose();
    expect(t.views.every((view) => view.webContents.destroyed)).toBe(true);
    expect(t.windowContents.listenerCount('before-input-event')).toBe(0);
  });

  describe('for agents', () => {
    it('opens a page behind the one showing and waits for it to load', async () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'mine.example' });
      const mine = t.state().activeId;
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      const contents = t.views[1]!.webContents;
      contents.emit('did-start-loading');
      contents.url = 'https://docs.example/start';
      contents.emit('page-title-updated', {}, 'Docs');
      contents.emit('did-stop-loading');

      const tab = await opening;

      expect(contents.loads).toEqual(['https://docs.example/']);
      expect(tab).toMatchObject({
        url: 'https://docs.example/start',
        title: 'Docs',
        loading: false,
        byAgent: true,
        profile: AGENT_TABS_PROFILE,
      });
      expect(t.views[1]!.profile).toBe(AGENT_TABS_PROFILE);
      expect(t.state().activeId).toBe(mine);
      expect(t.views[1]!.visible).toBe(false);
      expect(contents.calls).not.toContain('focus');
    });

    it("opens in agents' own profile when they have one", async () => {
      const t = setUp(AGENT_PROFILE_ID);
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      t.views[0]!.webContents.emit('did-stop-loading');
      expect((await opening).profile).toBe(AGENT_PROFILE_ID);
      expect(t.views[0]!.profile).toBe(AGENT_PROFILE_ID);
      // The user's next tab is theirs, not agents'.
      t.tabs.act({ type: 'select', id: (await opening).id });
      t.tabs.act({ type: 'open' });
      expect(t.state().tabs.at(-1)?.profile).toBe('personal');
    });

    it('gives the tab as it is when the page takes too long', async () => {
      vi.useFakeTimers();
      try {
        const t = setUp();
        const opening = t.tabs.openForAgent('https://slow.example/', 20_000);
        t.views[0]!.webContents.emit('did-start-loading');
        await vi.advanceTimersByTimeAsync(20_000);
        await expect(opening).resolves.toMatchObject({ loading: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses addresses that are not web pages', async () => {
      const t = setUp();
      await expect(
        t.tabs.openForAgent('file:///etc/passwd', 20_000),
      ).rejects.toThrow('Agents may only open web pages.');
      expect(t.tabs.state().tabs).toEqual([]);
    });

    it('fails when the tab closes before its page loads', async () => {
      const t = setUp();
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      t.tabs.act({ type: 'close', id: t.state().tabs[0]!.id });
      await expect(opening).rejects.toThrow('closed before its page loaded');
    });

    it('fails when the window closes before the page loads', async () => {
      const t = setUp();
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      t.tabs.dispose();
      await expect(opening).rejects.toThrow('The window closed.');
    });

    it("closes the agents' own tabs only", async () => {
      const t = setUp();
      t.tabs.act({ type: 'open', text: 'mine.example' });
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      t.views[1]!.webContents.emit('did-stop-loading');
      const theirs = await opening;
      const [mine] = t.state().tabs;

      expect(() => t.tabs.closeForAgent(mine!.id)).toThrow(
        'Agents may only close tabs they opened.',
      );
      t.tabs.closeForAgent(theirs.id);
      expect(t.state().tabs.map((tab) => tab.id)).toEqual([mine!.id]);
      expect(t.views[1]!.webContents.destroyed).toBe(true);
    });
  });

  describe('clip', () => {
    function withPage() {
      const t = setUp();
      t.tabs.act({ type: 'open', text: 'example.com' });
      const { id } = t.state().tabs[0]!;
      const contents = t.views[0]!.webContents;
      contents.url = 'https://example.com/';
      contents.emit('page-title-updated', {}, 'Example');
      contents.emit('did-stop-loading');
      return { t, id, contents };
    }

    it("reads the page in its own world and adds the tab's address and title", async () => {
      const { t, id, contents } = withPage();
      contents.scriptAnswer = Promise.resolve({
        markdown: 'Hello',
        truncated: false,
      });
      await expect(t.tabs.clip(id, 'selection')).resolves.toEqual({
        url: 'https://example.com/',
        title: 'Example',
        markdown: 'Hello',
        truncated: false,
      });
      expect(contents.scripts).toHaveLength(1);
      expect(contents.scripts[0]!.world).not.toBe(0);
      expect(contents.scripts[0]!.code).toContain('"selection"');
    });

    it('cuts an answer longer than a clip may be', async () => {
      const { t, id, contents } = withPage();
      contents.scriptAnswer = Promise.resolve({
        markdown: 'x'.repeat(300_000),
        truncated: false,
      });
      const clip = await t.tabs.clip(id, 'article');
      expect(clip.markdown).toHaveLength(200_000);
      expect(clip.truncated).toBe(true);
    });

    it('refuses a tab without a page, and a page that gives no clip', async () => {
      const t = setUp();
      t.tabs.act({ type: 'open' });
      await expect(
        t.tabs.clip(t.state().tabs[0]!.id, 'article'),
      ).rejects.toThrow('This tab shows no page to clip.');
      const { t: other, id, contents } = withPage();
      contents.scriptAnswer = Promise.resolve({ markdown: 3 });
      await expect(other.tabs.clip(id, 'article')).rejects.toThrow(
        'The page did not answer. Try again.',
      );
    });

    it('gives up on a page that never answers', async () => {
      vi.useFakeTimers();
      try {
        const { t, id, contents } = withPage();
        contents.scriptAnswer = new Promise(() => undefined);
        const clip = t.tabs.clip(id, 'article');
        const failed = expect(clip).rejects.toThrow('did not answer');
        await vi.advanceTimersByTimeAsync(10_000);
        await failed;
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
