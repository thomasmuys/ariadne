import type {
  BrowserWindow,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from './browser-state.ts';
import { asView, FakeContents, FakeView } from './test-fixtures/fake-page.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';
import type { PinStore } from './tab-pins.ts';
import { WindowTabs } from './window-tabs.ts';
import { ZoomStore } from './zoom.ts';

const mac = process.platform === 'darwin';
const BOUNDS = { x: 240, y: 80, width: 800, height: 600 };

function setUp(
  agentProfile: () => string = () => AGENT_PROFILE_ID,
  pins?: PinStore,
) {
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
  const menus: {
    template: MenuItemConstructorOptions[];
    at: { x: number; y: number } | undefined;
  }[] = [];
  const copied: string[] = [];
  const savePdf = vi.fn();
  const tabs = new WindowTabs({
    // The fakes stand in for the few parts of Electron's types used here.
    window: window as unknown as BrowserWindow,
    createView: (profile, byAgent) => {
      const view = new FakeView(profile, byAgent);
      views.push(view);
      return asView(view);
    },
    send: (next) => (state = next),
    focusAddress,
    openFind,
    stepWindow,
    showMenu: (template, at) => menus.push({ template, at }),
    copyText: (text) => copied.push(text),
    savePdf,
    zoom,
    onPage: (tab, navigated) => pages.push([tab.url, tab.title, navigated]),
    now: () => time,
    agentProfile,
    ...(pins ? { pins } : {}),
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
    menus,
    copied,
    savePdf,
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

  it('names each tab’s page and says which views are agents’', async () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    await t.tabs.openForAgent('https://agent.example/', 0).catch(() => {});
    const [user, agent] = t.state().tabs;
    expect(user!.pageId).toBe(t.views[0]!.webContents.id);
    expect(agent!.pageId).toBe(t.views[1]!.webContents.id);
    expect(t.views.map((view) => view.byAgent)).toEqual([false, true]);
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

  it('follows the page and steps its history', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'example.com' });
    const contents = t.views[0]!.webContents;
    contents.url = 'https://example.com/next';
    contents.history.back = true;
    contents.emit('did-navigate');
    contents.emit('page-title-updated', {}, 'Next');
    const [tab] = t.state().tabs;
    expect(tab).toMatchObject({
      url: 'https://example.com/next',
      title: 'Next',
      canGoBack: true,
    });
    t.tabs.act({ type: 'back', id: tab!.id });
    t.tabs.act({ type: 'reload', id: tab!.id });
    expect(contents.calls).toEqual(['back', 'reload']);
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

  it('switches tabs with Ctrl+Tab, Ctrl+Shift+Tab and Ctrl+1 to 9', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    for (const text of ['a.example', 'b.example', 'c.example']) {
      t.tabs.act({ type: 'open', text });
    }
    const [a, b, c] = t.state().tabs.map((tab) => tab.id);
    const ctrl = { control: true };
    expect(t.key(t.views[2]!.webContents, 'Tab', ctrl)).toBe(true);
    expect(t.state().activeId).toBe(a);
    expect(t.views[0]!.visible).toBe(true);
    expect(t.key(t.windowContents, 'Tab', { ...ctrl, shift: true })).toBe(true);
    expect(t.state().activeId).toBe(c);
    t.views[1]!.webContents.calls.length = 0;
    t.key(t.windowContents, '2', t.command);
    expect(t.state().activeId).toBe(b);
    // The page shown takes the keyboard, so the next key reaches it.
    expect(t.views[1]!.webContents.calls).toEqual(['focus']);
    t.key(t.windowContents, '9', t.command);
    expect(t.state().activeId).toBe(c);
    // No fifth tab: nothing changes, and the key is still the browser's.
    expect(t.key(t.windowContents, '5', t.command)).toBe(true);
    expect(t.state().activeId).toBe(c);
    t.tabs.act({ type: 'layout', shown: false });
    expect(t.key(t.windowContents, 'Tab', ctrl)).toBe(false);
  });

  it('moves the shown tab with Ctrl+Shift+Page Up and Page Down', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    for (const text of ['a.example', 'b.example']) {
      t.tabs.act({ type: 'open', text });
    }
    const [a, b] = t.state().tabs.map((tab) => tab.id);
    const shift = { ...t.command, shift: true };
    expect(t.key(t.views[1]!.webContents, 'PageUp', shift)).toBe(true);
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([b, a]);
    t.key(t.windowContents, 'PageUp', shift);
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([b, a]);
    t.key(t.windowContents, 'PageDown', shift);
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([a, b]);
    t.tabs.act({ type: 'move', id: b!, over: a!, after: false });
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([b, a]);
  });

  it('pins a tab from its menu: first, kept on Ctrl+W, closed from the menu', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    for (const text of ['a.example', 'b.example']) {
      t.tabs.act({ type: 'open', text });
    }
    const [a, b] = t.state().tabs.map((tab) => tab.id);
    const menu = (id: string, at?: { x: number; y: number }) => {
      t.tabs.act({ type: 'tab-menu', id, ...(at ? { at } : {}) });
      return t.menus.at(-1)!;
    };
    const click = (id: string, label: string) => {
      const item = menu(id).template.find((each) => each.label === label);
      (item!.click as () => void)();
    };
    expect(menu(b!, { x: 5, y: 6 }).at).toEqual({ x: 5, y: 6 });
    click(b!, 'Pin tab');
    expect(t.state().tabs.map((tab) => [tab.id, tab.pinned])).toEqual([
      [b, true],
      [a, false],
    ]);
    // Neither a drag nor Ctrl+W takes it out of its place or closes it.
    t.tabs.act({ type: 'move', id: a!, over: b!, after: false });
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([b, a]);
    t.tabs.act({ type: 'select', id: b! });
    expect(t.key(t.windowContents, 'w', t.command)).toBe(true);
    expect(t.state().tabs).toHaveLength(2);
    expect(menu(b!).template.map((each) => each.label)).toEqual([
      'Unpin tab',
      undefined,
      'Close tab',
    ]);
    click(b!, 'Close tab');
    expect(t.state().tabs.map((tab) => tab.id)).toEqual([a]);
    // Reopened, it is pinned again.
    t.key(t.windowContents, 'T', { ...t.command, shift: true });
    expect(t.state().tabs[0]).toMatchObject({
      url: 'https://b.example/',
      pinned: true,
    });
    click(t.state().tabs[0]!.id, 'Unpin tab');
    expect(t.state().tabs.map((tab) => tab.pinned)).toEqual([false, false]);
    // Hidden, the browser shows no menus.
    t.tabs.act({ type: 'layout', shown: false });
    const count = t.menus.length;
    t.tabs.act({ type: 'tab-menu', id: a! });
    expect(t.menus).toHaveLength(count);
  });

  it("offers no pin for an agent's tab", async () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    const opening = t.tabs.openForAgent('https://agent.example/', 1000);
    t.views[0]!.webContents.emit('did-stop-loading');
    t.tabs.act({ type: 'tab-menu', id: (await opening).id });
    expect(t.menus[0]!.template.map((each) => each.label)).toEqual([
      'Close tab',
    ]);
  });

  it('keeps pinned tabs for the next window, in their profile', () => {
    let saved: unknown = {
      tabs: [
        { url: 'https://mail.example/', profile: 'p-work' },
        { url: 'https://gone.example/', profile: 'p-gone' },
        { url: 'javascript:alert(1)', profile: 'personal' },
      ],
    };
    const save = vi.fn((data: unknown) => (saved = data));
    const store: PinStore = {
      load: () => saved,
      save,
      known: (profile) => profile !== 'p-gone',
    };
    const t = setUp(undefined, store);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    expect(t.state().tabs).toMatchObject([
      { url: 'https://mail.example/', profile: 'p-work', pinned: true },
    ]);
    expect(t.views[0]!.webContents.loads).toEqual(['https://mail.example/']);
    expect(t.views[0]!.webContents.calls).not.toContain('focus');
    t.tabs.act({ type: 'open', text: 'news.example', profile: 'personal' });
    const news = t.state().activeId!;
    t.tabs.act({ type: 'tab-menu', id: news });
    (t.menus[0]!.template[0]!.click as () => void)();
    expect(saved).toEqual({
      tabs: [
        { url: 'https://mail.example/', profile: 'p-work' },
        { url: 'https://news.example/', profile: 'personal' },
      ],
    });
    // Saved only when the pinned tabs change.
    const saves = save.mock.calls.length;
    t.tabs.act({ type: 'select', id: t.state().tabs[0]!.id });
    expect(save).toHaveBeenCalledTimes(saves);
    t.tabs.closeProfile('p-work');
    expect(saved).toEqual({
      tabs: [{ url: 'https://news.example/', profile: 'personal' }],
    });
    // A window closing keeps them.
    t.tabs.dispose();
    expect(save).toHaveBeenCalledTimes(saves + 1);
  });

  it('reopens closed tabs, last first, in their profile, place and history', () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.act({ type: 'open', text: 'b.example', profile: 'p-work' });
    t.tabs.act({ type: 'open', text: 'c.example', profile: 'personal' });
    const [a, b] = t.state().tabs.map((tab) => tab.id);
    const page = t.views[1]!.webContents;
    page.entries = {
      list: [
        { url: 'https://b.example/', title: 'B' },
        { url: 'https://b.example/next', title: 'Next', pageState: 's' },
      ],
      index: 1,
    };
    t.tabs.act({ type: 'close', id: b! });
    t.tabs.act({ type: 'select', id: a! });
    t.key(t.windowContents, 'w', t.command);
    const shiftT = { ...t.command, shift: true };
    expect(t.key(t.windowContents, 'T', shiftT)).toBe(true);
    // The tab closed last comes first, back in the first place.
    expect(t.state().tabs.map((tab) => tab.url)).toEqual([
      'https://a.example/',
      'https://c.example/',
    ]);
    expect(t.views[3]!.webContents.restored).toEqual([
      { entries: [{ url: 'https://a.example/', title: '' }], index: 0 },
    ]);
    t.key(t.windowContents, 'T', shiftT);
    const tabs = t.state().tabs;
    expect(tabs.map((tab) => [tab.url, tab.profile])).toEqual([
      ['https://a.example/', 'personal'],
      ['https://b.example/next', 'p-work'],
      ['https://c.example/', 'personal'],
    ]);
    expect(t.state().activeId).toBe(tabs[1]!.id);
    expect(t.views[4]!.profile).toBe('p-work');
    expect(t.views[4]!.webContents.restored).toEqual([
      { entries: page.entries.list, index: 1 },
    ]);
    expect(t.views[4]!.webContents.calls).toContain('focus');
    // Nothing left to reopen.
    expect(t.key(t.windowContents, 'T', shiftT)).toBe(true);
    expect(t.state().tabs).toHaveLength(3);
  });

  it('reopens only tabs the user closed, never a deleted profile’s', async () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open' });
    t.tabs.act({ type: 'close', id: t.state().activeId! });
    t.tabs.act({ type: 'open', text: 'a.example', profile: 'p-work' });
    t.tabs.act({ type: 'close', id: t.state().activeId! });
    t.tabs.closeProfile('p-work');
    const opening = t.tabs.openForAgent('https://agent.example/', 1000);
    t.views[1]!.webContents.emit('did-stop-loading');
    t.tabs.closeForAgent((await opening).id);
    t.key(t.windowContents, 'T', { ...t.command, shift: true });
    expect(t.state().tabs).toHaveLength(0);
  });

  it("reopens an agent's tab the user closed as the user's, once per press", async () => {
    const t = setUp();
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.act({ type: 'close', id: t.state().activeId! });
    const opening = t.tabs.openForAgent('https://agent.example/', 1000);
    t.views[1]!.webContents.emit('did-stop-loading');
    t.tabs.act({ type: 'close', id: (await opening).id });
    const shiftT = { ...t.command, shift: true };
    // A held key repeats: only the first press reopens.
    t.key(t.windowContents, 'T', shiftT);
    t.key(t.windowContents, 'T', { ...shiftT, isAutoRepeat: true });
    expect(t.state().tabs).toMatchObject([
      {
        url: 'https://agent.example/',
        profile: AGENT_PROFILE_ID,
        byAgent: false,
      },
    ]);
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

    it('prints the shown page with Ctrl+P, in the page or the window', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open' });
      // A tab without a page has nothing to print.
      expect(t.key(t.windowContents, 'p', t.command)).toBe(true);
      t.tabs.act({ type: 'navigate', id: t.state().activeId!, text: 'a.com' });
      const page = t.views[0]!.webContents;
      expect(page.menuCalls).toEqual([]);
      expect(t.key(page, 'p', t.command)).toBe(true);
      expect(t.key(t.windowContents, 'p', t.command)).toBe(true);
      expect(page.menuCalls).toEqual(['print:true', 'print:true']);
      // Held down, it prints once.
      t.key(page, 'p', { ...t.command, isAutoRepeat: true });
      expect(page.menuCalls).toHaveLength(2);
      t.tabs.act({ type: 'layout', shown: false });
      expect(t.key(t.windowContents, 'p', t.command)).toBe(false);
      expect(page.menuCalls).toHaveLength(2);
    });

    it('finds in the page and shows the matches in its tab', () => {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'a.com' });
      const id = t.state().activeId!;
      const page = t.views[0]!.webContents;
      t.tabs.act({
        type: 'find',
        id,
        text: 'word',
        forward: true,
        again: false,
      });
      expect(page.finds).toEqual([
        { text: 'word', forward: true, findNext: true },
      ]);
      found(page, 1);
      expect(t.state().tabs[0]?.found).toEqual({
        text: 'word',
        active: 1,
        matches: 3,
      });
      // A new document ends the find.
      page.url = 'https://a.com/next';
      page.emit('did-navigate');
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

  it('asks on the tab’s bar, one question at a time, and drops them with the page', () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'meet.example' });
    const [mine] = t.state().tabs;
    const asked: string[] = [];
    const request = (name: string, answers: Record<string, boolean>) => ({
      origin: 'https://meet.example',
      check: () => answers[name] ?? ['camera' as const],
      remember: (_kinds: unknown, answer: string) => {
        answers[name] = answer === 'allow';
      },
      done: (granted: boolean) => asked.push(`${name}:${granted}`),
    });
    t.tabs.askPermission(mine!.id, request('first', {}));
    t.tabs.askPermission(mine!.id, request('second', {}));
    const prompt = t.state().tabs[0]!.permission!;
    expect(prompt).toMatchObject({ kinds: ['camera'] });
    // A click on an older bar does nothing.
    t.tabs.act({
      type: 'permission',
      id: mine!.id,
      prompt: 'old',
      answer: 'allow',
    });
    expect(asked).toEqual([]);
    t.tabs.act({
      type: 'permission',
      id: mine!.id,
      prompt: prompt.id,
      answer: 'allow',
    });
    expect(asked).toEqual(['first:true']);
    expect(t.state().tabs[0]!.permission?.id).not.toBe(prompt.id);
    // The page went on to another document: its question goes unanswered.
    t.views[0]!.webContents.emit('did-navigate');
    expect(asked).toEqual(['first:true', 'second:false']);
    expect(t.state().tabs[0]!.permission).toBeUndefined();
    // Closing the tab refuses what it waits for.
    t.tabs.askPermission(mine!.id, request('third', {}));
    t.tabs.act({ type: 'close', id: mine!.id });
    expect(asked.at(-1)).toBe('third:false');
  });

  it("passes a sign-in answer to its tab's page, and never asks in agents' tabs", async () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'intranet.example' });
    const login = (contents: FakeContents) => {
      const answers: string[][] = [];
      contents.emit(
        'login',
        { preventDefault: () => undefined },
        {
          url: 'https://intranet.example/',
          isRequestForNavigation: true,
          firstAuthAttempt: true,
        },
        { isProxy: false, scheme: 'basic', host: 'h', port: 443, realm: '' },
        (...given: string[]) => answers.push(given),
      );
      return answers;
    };
    const answers = login(t.views[0]!.webContents);
    const tab = t.state().tabs[0]!;
    expect(tab.signIn?.origin).toBe('https://intranet.example');
    t.tabs.act({
      type: 'sign-in',
      id: tab.id,
      prompt: tab.signIn!.id,
      credentials: { user: 'ann', password: 'pw' },
    });
    expect(answers).toEqual([['ann', 'pw']]);
    expect(t.state().tabs[0]!.signIn).toBeUndefined();
    const opening = t.tabs
      .openForAgent('https://intranet.example/', 10)
      .catch(() => undefined);
    expect(login(t.views[1]!.webContents)).toEqual([[]]);
    await opening;
  });

  it('never asks in agents’ tabs and shows a tab whose notification was clicked', async () => {
    const t = setUp();
    t.tabs.act({ type: 'open', text: 'mine.example' });
    const opening = t.tabs
      .openForAgent('https://agent.example/', 10)
      .catch(() => undefined);
    const agentTab = t.state().tabs.find((tab) => tab.byAgent)!;
    const done = vi.fn();
    t.tabs.askPermission(agentTab.id, {
      origin: 'https://agent.example',
      check: () => ['camera'],
      remember: vi.fn(),
      done,
    });
    expect(done).toHaveBeenCalledWith(false);
    expect(t.state().tabs.every((tab) => !tab.permission)).toBe(true);
    t.tabs.showTab(agentTab.id);
    expect(t.state().activeId).toBe(agentTab.id);
    t.tabs.act({ type: 'close', id: agentTab.id });
    await opening;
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
        profile: AGENT_PROFILE_ID,
      });
      expect(t.views[1]!.profile).toBe(AGENT_PROFILE_ID);
      expect(t.state().activeId).toBe(mine);
      expect(t.views[1]!.visible).toBe(false);
      expect(contents.calls).not.toContain('focus');
    });

    it("opens in agents' own profile, and the user's next tab in theirs", async () => {
      const t = setUp();
      const opening = t.tabs.openForAgent('https://docs.example/', 20_000);
      t.views[0]!.webContents.emit('did-stop-loading');
      expect((await opening).profile).toBe(AGENT_PROFILE_ID);
      expect(t.views[0]!.profile).toBe(AGENT_PROFILE_ID);
      // The user's next tab is theirs, not agents'.
      t.tabs.act({ type: 'select', id: (await opening).id });
      t.tabs.act({ type: 'open' });
      expect(t.state().tabs.at(-1)?.profile).toBe('personal');
    });

    it('opens in the profile chosen for agents at the time', async () => {
      let chosen = 'p-work';
      const t = setUp(() => chosen);
      const first = t.tabs.openForAgent('https://a.example/', 20_000);
      t.views[0]!.webContents.emit('did-stop-loading');
      expect((await first).profile).toBe('p-work');
      chosen = AGENT_PROFILE_ID;
      const second = t.tabs.openForAgent('https://b.example/', 20_000);
      t.views[1]!.webContents.emit('did-stop-loading');
      expect((await second).profile).toBe(AGENT_PROFILE_ID);
      expect(t.views.map((view) => view.profile)).toEqual([
        'p-work',
        AGENT_PROFILE_ID,
      ]);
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

    it("reads the page and adds the tab's address and title", async () => {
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
    });

    it('refuses a tab without a page', async () => {
      const t = setUp();
      t.tabs.act({ type: 'open' });
      await expect(
        t.tabs.clip(t.state().tabs[0]!.id, 'article'),
      ).rejects.toThrow('This tab shows no page to clip.');
    });
  });

  describe('right-click menu', () => {
    const at = { x: 30, y: 40 };
    const params = (more: object = {}) => ({
      ...at,
      linkURL: '',
      srcURL: '',
      pageURL: 'https://example.com/',
      mediaType: 'none',
      hasImageContents: false,
      isEditable: false,
      selectionText: '',
      misspelledWord: '',
      dictionarySuggestions: [],
      editFlags: { canCut: true, canCopy: true, canPaste: true },
      menuSourceType: 'mouse',
      ...more,
    });
    function shown() {
      const t = setUp();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      t.tabs.act({ type: 'open', text: 'example.com' });
      const contents = t.views[0]!.webContents;
      contents.url = 'https://example.com/';
      contents.emit('did-stop-loading');
      const rightClick = (more?: object) => {
        contents.emit('context-menu', {}, params(more));
        return t.menus.at(-1);
      };
      const click = (label: string, more?: object) => {
        const item = rightClick(more)?.template.find((i) => i.label === label);
        if (!item?.click) throw new Error(`No ${label} item`);
        // The menu's own click arguments aren't read.
        (item.click as () => void)();
      };
      return { t, contents, rightClick, click };
    }

    it('shows at the pointer for a mouse, under the spot for the menu key', () => {
      const { rightClick } = shown();
      expect(rightClick()?.at).toBeUndefined();
      expect(rightClick({ menuSourceType: 'keyboard' })?.at).toEqual({
        x: 270,
        y: 120,
      });
    });

    it('shows nothing while the browser is hidden', () => {
      const { t, rightClick } = shown();
      t.tabs.act({ type: 'layout', shown: false });
      expect(rightClick()).toBeUndefined();
    });

    it("opens a link in a new tab, in front or behind, in the page's profile", () => {
      const { t, click } = shown();
      const [first] = t.state().tabs;
      const link = { linkURL: 'https://example.com/a' };
      click('Open link in background tab', link);
      expect(t.state().activeId).toBe(first!.id);
      expect(t.views[1]!.webContents.loads).toEqual(['https://example.com/a']);
      click('Open link in new tab', link);
      expect(t.state().tabs).toHaveLength(3);
      expect(t.state().activeId).toBe(t.state().tabs[1]!.id);
      expect(t.state().tabs.map((tab) => tab.profile)).toEqual(
        Array(3).fill(first!.profile),
      );
    });

    it('opens a page’s source in a new tab', () => {
      const { t, click } = shown();
      click('View page source');
      expect(t.views[1]!.webContents.loads).toEqual([
        'view-source:https://example.com/',
      ]);
    });

    it('copies the link address and runs the page’s own actions', () => {
      const { t, contents, click } = shown();
      click('Copy link address', { linkURL: 'mailto:me@example.com' });
      expect(t.copied).toEqual(['mailto:me@example.com']);
      click('Paste', { isEditable: true });
      click('Inspect');
      click('Inspect');
      expect(contents.menuCalls).toEqual([
        'paste',
        'devtools:detach',
        'inspect:30,40',
        'inspect:30,40',
      ]);
    });

    it('prints the page and saves it as a PDF', () => {
      const { t, contents, click } = shown();
      click('Print…');
      expect(contents.menuCalls).toEqual(['print:true']);
      click('Save as PDF');
      expect(t.savePdf).toHaveBeenCalledWith(contents);
    });

    it('does nothing once the browser is hidden or the page moved on', () => {
      const { t, contents, rightClick } = shown();
      const paste = () =>
        rightClick({ isEditable: true })?.template.find(
          (i) => i.label === 'Paste',
        )?.click as () => void;
      const hidden = paste();
      t.tabs.act({ type: 'layout', shown: false });
      hidden();
      t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
      const moved = paste();
      contents.url = 'https://example.com/other';
      contents.emit('did-navigate');
      moved();
      expect(contents.menuCalls).toEqual([]);
    });

    it('does nothing once its tab closed', () => {
      const { t, contents, rightClick } = shown();
      const item = rightClick({ isEditable: true })?.template.find(
        (i) => i.label === 'Paste',
      );
      t.tabs.act({ type: 'close', id: t.state().tabs[0]!.id });
      (item?.click as () => void)();
      expect(contents.menuCalls).toEqual([]);
    });
  });
});
