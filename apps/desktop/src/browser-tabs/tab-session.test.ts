import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState, BrowserTab } from './browser-state.ts';
import { MAX_ENTRY_URL_LENGTH } from './closed-tabs.ts';
import { MAX_TABS } from './tab-list.ts';
import {
  MAX_SESSION_STATE_LENGTH,
  parseSession,
  SESSION_SAVE_DELAY_MS,
  sessionOf,
  TabSession,
  type Session,
  type SessionStore,
} from './tab-session.ts';
import type { OnStart } from './on-start.ts';
import { BOUNDS, setUp } from './test-fixtures/window-tabs-setup.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const tab = (change: Partial<BrowserTab>): BrowserTab => ({
  id: 'tab-1',
  url: 'https://a.example/',
  title: 'A',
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

const page = (url: string, title = '') => ({ url, title });

/** A store in memory, saving into `saved`. */
function memoryStore(
  saved: unknown,
  onStart: OnStart = 'continue',
  known: (profile: string) => boolean = () => true,
) {
  const saves = vi.fn((text: string) => {
    store.saved = JSON.parse(text) as unknown;
  });
  const store: SessionStore & { saved: unknown; saves: typeof saves } = {
    saved,
    saves,
    onStart: () => onStart,
    load: () => store.saved,
    save: (text) => saves(text),
    known,
  };
  return store;
}

describe('parseSession', () => {
  it('keeps web pages in well-named profiles, pinned first, and follows the shown tab', () => {
    const session = parseSession({
      tabs: [
        {
          profile: 'personal',
          pinned: false,
          title: 'News',
          history: {
            entries: [
              page('https://news.example/', 'News'),
              { url: 'https://news.example/2', title: 'Two', pageState: 's' },
            ],
            index: 1,
          },
        },
        { profile: '../etc', pinned: false, url: 'https://x.example/' },
        {
          profile: 'p-work',
          pinned: false,
          history: { entries: [page('javascript:alert(1)')], index: 0 },
        },
        {
          profile: 'p-work',
          pinned: true,
          title: 7,
          history: { entries: [page('https://mail.example/')], index: 0 },
        },
      ],
      active: 0,
    });
    expect(session).toEqual({
      tabs: [
        {
          profile: 'p-work',
          pinned: true,
          title: '',
          history: { entries: [page('https://mail.example/')], index: 0 },
        },
        {
          profile: 'personal',
          pinned: false,
          title: 'News',
          history: {
            entries: [
              page('https://news.example/', 'News'),
              { url: 'https://news.example/2', title: 'Two', pageState: 's' },
            ],
            index: 1,
          },
        },
      ],
      active: 1,
    });
  });

  it('reads the pinned tabs of older builds', () => {
    expect(
      parseSession({
        tabs: [{ url: 'https://mail.example/', profile: 'p-work' }],
      }),
    ).toEqual({
      tabs: [
        {
          profile: 'p-work',
          pinned: true,
          title: '',
          history: { entries: [page('https://mail.example/')], index: 0 },
        },
      ],
      active: -1,
    });
  });

  it('reads nothing from a broken file, and at most a window of tabs', () => {
    expect(parseSession(undefined)).toEqual({ tabs: [], active: -1 });
    expect(parseSession({ tabs: 'x' })).toEqual({ tabs: [], active: -1 });
    expect(
      parseSession({ tabs: [null, 3, { profile: 'personal', history: 1 }] }),
    ).toEqual({ tabs: [], active: -1 });
    const many = Array.from({ length: MAX_TABS + 5 }, (_, at) => ({
      profile: 'personal',
      pinned: false,
      history: { entries: [page(`https://${at}.example/`)], index: 0 },
    }));
    expect(parseSession({ tabs: many, active: MAX_TABS + 1 })).toMatchObject({
      active: -1,
    });
    expect(parseSession({ tabs: many }).tabs).toHaveLength(MAX_TABS);
  });

  it('caps page state and drops addresses too long to keep', () => {
    const big = 'x'.repeat(MAX_SESSION_STATE_LENGTH + 1);
    const { tabs } = parseSession({
      tabs: [
        {
          profile: 'personal',
          pinned: false,
          history: {
            entries: [
              page(`https://a.example/${'a'.repeat(MAX_ENTRY_URL_LENGTH)}`),
              { url: 'https://b.example/', title: 'B', pageState: big },
            ],
            index: 1,
          },
        },
      ],
    });
    expect(tabs[0]!.history).toEqual({
      entries: [page('https://b.example/', 'B')],
      index: 0,
    });
  });
});

describe('sessionOf', () => {
  it('keeps the user’s tabs that show a page, with their history', () => {
    const state: BrowserState = {
      version: 1,
      tabs: [
        tab({ id: 'a', pinned: true }),
        tab({ id: 'agent', byAgent: true, url: 'https://agent.example/' }),
        tab({ id: 'new', url: '' }),
        tab({ id: 'b', url: 'https://b.example/', title: 'B' }),
      ],
      activeId: 'b',
    };
    const session = sessionOf(state, (id) =>
      id === 'b'
        ? {
            entries: [page('chrome://settings'), page('https://b.example/')],
            index: 1,
          }
        : undefined,
    );
    expect(session).toEqual({
      tabs: [
        {
          profile: 'personal',
          pinned: true,
          title: 'A',
          history: { entries: [page('https://a.example/')], index: 0 },
        },
        {
          profile: 'personal',
          pinned: false,
          title: 'B',
          history: { entries: [page('https://b.example/')], index: 0 },
        },
      ],
      active: 1,
    });
  });
});

describe('TabSession', () => {
  const one: Session = {
    tabs: [
      {
        profile: 'personal',
        pinned: false,
        title: '',
        history: { entries: [page('https://a.example/')], index: 0 },
      },
    ],
    active: 0,
  };

  it('saves a moment after changes, only what changed, and goes on when a save fails', () => {
    const store = memoryStore(undefined);
    let session = one;
    const kept = new TabSession(store, () => session);
    kept.changed();
    kept.changed();
    expect(store.saves).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    expect(store.saves).toHaveBeenCalledTimes(1);
    kept.changed();
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    expect(store.saves).toHaveBeenCalledTimes(1);
    session = { tabs: [], active: -1 };
    store.saves.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    kept.save();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    kept.changed();
    kept.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('opens only pinned tabs and a new tab when the user chose a new tab', () => {
    const saved = {
      tabs: [
        { ...one.tabs[0], pinned: true },
        { ...one.tabs[0], profile: 'p-gone' },
        one.tabs[0],
      ],
      active: 2,
    };
    expect(new TabSession(memoryStore(saved), () => one).load()).toEqual({
      tabs: [
        { ...one.tabs[0], pinned: true },
        { ...one.tabs[0], profile: 'p-gone' },
        one.tabs[0],
      ],
      active: 2,
      newTab: false,
    });
    const gone = memoryStore(saved, 'continue', (p) => p !== 'p-gone');
    expect(new TabSession(gone, () => one).load()).toMatchObject({
      active: 1,
    });
    expect(
      new TabSession(memoryStore(saved, 'new-tab'), () => one).load(),
    ).toEqual({
      tabs: [{ ...one.tabs[0], pinned: true }],
      active: -1,
      newTab: true,
    });
    expect(
      new TabSession(memoryStore(undefined, 'new-tab'), () => one).load(),
    ).toEqual({ tabs: [], active: -1, newTab: false });
  });
});

describe('Restoring a window’s tabs', () => {
  /** A window whose tabs were saved: a pinned mail tab and two news pages. */
  function restart(onStart: OnStart = 'continue') {
    const store = memoryStore(undefined, onStart);
    const before = setUp(undefined, store);
    before.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    before.tabs.act({ type: 'open', text: 'mail.example', profile: 'p-work' });
    before.tabs.act({
      type: 'open',
      text: 'news.example',
      profile: 'personal',
    });
    before.tabs.act({ type: 'open', text: 'blog.example' });
    before.tabs.act({ type: 'open' });
    const [mail, news] = before.state().tabs.map((each) => each.id);
    before.tabs.act({ type: 'tab-menu', id: mail! });
    (before.menus[0]!.template[0]!.click as () => void)();
    before.views[1]!.webContents.entries = {
      list: [
        page('https://news.example/', 'News'),
        { url: 'https://news.example/today', title: 'Today', pageState: 's' },
      ],
      index: 1,
    };
    before.tabs.act({ type: 'select', id: news! });
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    before.tabs.dispose();
    const after = setUp(undefined, store);
    return { before, after, store };
  }

  it('brings every tab back in its profile and order, asleep until shown', () => {
    const { after } = restart();
    expect(after.tabs.state().tabs).toMatchObject([
      { url: 'https://mail.example/', profile: 'p-work', pinned: true },
      {
        url: 'https://news.example/today',
        title: 'Today',
        asleep: true,
        canGoBack: true,
        canGoForward: false,
      },
      { url: 'https://blog.example/', asleep: true },
    ]);
    // The pinned tab loads at once, as it never sleeps; the others wait.
    expect(after.views).toHaveLength(1);
    expect(after.views[0]!.webContents.restored).toEqual([
      { entries: [page('https://mail.example/')], index: 0 },
    ]);
    const news = after.tabs.state().tabs[1]!.id;
    expect(after.tabs.state().activeId).toBe(news);
    after.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    expect(after.views[1]!.webContents.restored).toEqual([
      {
        entries: [
          page('https://news.example/', 'News'),
          { url: 'https://news.example/today', title: 'Today', pageState: 's' },
        ],
        index: 1,
      },
    ]);
    expect(after.tabs.state().tabs[1]).toMatchObject({ asleep: false });
  });

  it('keeps a restored tab’s history when it is closed before it shows', () => {
    const { after } = restart();
    after.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    const blog = after.tabs.state().tabs[2]!.id;
    after.tabs.act({ type: 'close', id: blog });
    after.key(after.windowContents, 'T', { ...after.command, shift: true });
    expect(after.views.at(-1)!.webContents.restored).toEqual([
      { entries: [page('https://blog.example/')], index: 0 },
    ]);
  });

  it('saves the sleeping tabs again as they were', () => {
    const { after, store } = restart();
    const kept = () => {
      const { tabs, active } = store.saved as Session;
      return { active, histories: tabs.map((each) => each.history) };
    };
    const saved = kept();
    after.tabs.act({ type: 'layout', shown: false });
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    expect(store.saves).toHaveBeenCalled();
    expect(kept()).toEqual(saved);
  });

  it('leaves agents’ tabs out', async () => {
    const store = memoryStore(undefined);
    const t = setUp(undefined, store);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    const opening = t.tabs.openForAgent('https://agent.example/', 10);
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    await opening;
    expect(store.saved).toMatchObject({
      tabs: [{ history: { entries: [page('https://a.example/')] } }],
    });
    expect((store.saved as Session).tabs).toHaveLength(1);
  });

  it('saves at once when the window closes, and nothing after', () => {
    const store = memoryStore(undefined);
    const t = setUp(undefined, store);
    t.tabs.act({ type: 'layout', shown: true, bounds: BOUNDS });
    t.tabs.act({ type: 'open', text: 'a.example' });
    t.tabs.keepSession();
    expect(store.saves).toHaveBeenCalledTimes(1);
    t.tabs.act({ type: 'open', text: 'b.example' });
    t.tabs.dispose();
    t.tabs.keepSession();
    vi.advanceTimersByTime(SESSION_SAVE_DELAY_MS);
    expect(store.saves).toHaveBeenCalledTimes(1);
  });

  it('opens a new tab after the pinned ones when the user chose a new tab', () => {
    const { after } = restart('new-tab');
    const { tabs, activeId } = after.tabs.state();
    expect(tabs.map((each) => [each.url, each.pinned])).toEqual([
      ['https://mail.example/', true],
      ['', false],
    ]);
    expect(activeId).toBe(tabs[1]!.id);
  });
});
