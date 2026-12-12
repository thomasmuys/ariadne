// @vitest-environment happy-dom
import type { HostEvent, NewTabSites } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserTab,
  ClosedTabEntry,
} from '../../browser-tabs/browser-state.ts';
import type { NoticeAction } from '../notice.ts';
import { createNewTabPage } from './new-tab-page.ts';

const blank = (id = 'tab-1', change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: '',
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

const PNG = { type: 'image/png' as const, data: 'iVBORw==' };

const SITES: NewTabSites = {
  topSites: [
    {
      origin: 'https://github.com',
      url: 'https://github.com/x',
      title: 'X',
      visits: 5,
      icon: PNG,
    },
    {
      origin: 'https://www.news.example',
      url: 'https://www.news.example/',
      title: 'News',
      visits: 3,
    },
    {
      origin: 'https://docs.example',
      url: 'https://docs.example/',
      title: '',
      visits: 1,
    },
  ],
  removed: 0,
  bookmarks: [
    {
      id: '6f1c9d3e-0b7a-4a51-9d0e-2f3c4b5a6d7e',
      url: 'https://guide.example/start',
      title: 'Guide',
      createdAt: '2026-12-11T10:00:00.000Z',
    },
  ],
};

const CLOSED: ClosedTabEntry[] = [
  {
    id: 'closed-2',
    profile: 'personal',
    url: 'https://b.example/',
    title: 'B',
  },
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(answer: () => Promise<unknown> = () => Promise.resolve(SITES)) {
  const page = document.createElement('div');
  document.body.append(page);
  let hostEvent: (event: HostEvent) => void = () => undefined;
  const call = vi.fn((method: string, params?: unknown) => {
    void params;
    return method === 'browserHistory.newTab' ? answer() : Promise.resolve({});
  });
  const notices: { text: string; action?: NoticeAction }[] = [];
  const opened: [string, boolean][] = [];
  const reopened: string[] = [];
  const focusAddress = vi.fn();
  const view = createNewTabPage({
    page,
    api: {
      call: call as never,
      onHostEvent: (listener) => {
        hostEvent = listener;
        return () => undefined;
      },
      onHostState: () => () => undefined,
      getHostState: () => Promise.resolve({ status: 'connected' } as never),
    },
    open: (url, newTab) => opened.push([url, newTab]),
    reopen: (id) => reopened.push(id),
    openBookmarks: vi.fn(),
    focusAddress,
    onNotice: (text, action) =>
      notices.push(action ? { text, action } : { text }),
    onError: vi.fn(),
  });
  const root = page.querySelector<HTMLElement>('.new-tab')!;
  const tiles = () =>
    [...root.querySelectorAll<HTMLElement>('.new-tab-tile')].map(
      (tile) => tile.textContent,
    );
  const calls = (method: string) =>
    call.mock.calls.filter(([name]) => name === method).map(([, p]) => p);
  return {
    page,
    root,
    view,
    call,
    calls,
    tiles,
    notices,
    opened,
    reopened,
    focusAddress,
    event: (event: HostEvent['event']) =>
      hostEvent({ type: 'event', event, data: {} } as HostEvent),
  };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createNewTabPage', () => {
  it('shows top sites, bookmarks and closed tabs on a new tab only', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), CLOSED, true);
    await flush();

    expect(t.root.hidden).toBe(false);
    expect(t.calls('browserHistory.newTab')).toEqual([
      { profile: 'personal', closedOrigins: ['https://b.example'] },
    ]);
    expect(t.tiles()).toEqual(['github.com', 'Nnews.example', 'Ddocs.example']);
    expect(t.root.querySelector('.new-tab-tile img')).not.toBeNull();
    const rows = [...t.root.querySelectorAll('.new-tab-row')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'GGuideguide.example/start',
      'BBb.example',
    ]);

    t.view.render(blank('tab-1', { url: 'https://a.example/' }), [], true);
    expect(t.root.hidden).toBe(true);
    t.view.render(blank(), [], false);
    expect(t.root.hidden).toBe(true);
  });

  it('shows known icons and falls back to letters as tabs close on a new tab', async () => {
    let answer = SITES;
    const t = setUp(() => Promise.resolve(answer));
    await flush();
    t.view.render(blank(), CLOSED, true);
    await flush();
    answer = { ...SITES, closedIcons: { 'https://news.example': PNG } };
    t.view.render(
      blank(),
      [
        {
          id: 'closed-3',
          profile: 'work',
          url: 'https://news.example/story',
          title: 'Story',
        },
        ...CLOSED,
      ],
      true,
    );
    await flush();

    expect(t.calls('browserHistory.newTab').at(-1)).toEqual({
      profile: 'personal',
      closedOrigins: ['https://news.example', 'https://b.example'],
    });
    const marks = t.root.querySelectorAll(
      'section[aria-labelledby=new-tab-closed] .new-tab-mark',
    );
    const image = marks[0]!.querySelector('img');
    expect(image?.src).toMatch(/^blob:/);
    expect(marks[1]!.textContent).toBe('B');
    image!.dispatchEvent(new Event('error'));
    expect(marks[0]!.textContent).toBe('N');
  });

  it('opens a site in the tab, or in a new one with Ctrl or a middle click', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), CLOSED, true);
    await flush();
    const tile = t.root.querySelector<HTMLElement>('.new-tab-tile')!;
    tile.click();
    tile.dispatchEvent(new MouseEvent('click', { ctrlKey: true }));
    tile.dispatchEvent(new MouseEvent('auxclick', { button: 1 }));
    t.root.querySelectorAll<HTMLElement>('.new-tab-row')[1]!.click();

    expect(t.opened).toEqual([
      ['https://github.com/x', false],
      ['https://github.com/x', true],
      ['https://github.com/x', true],
    ]);
    expect(t.reopened).toEqual(['closed-2']);
  });

  it('removes a tile with Delete, moves the keyboard on and offers Undo', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const first = t.root.querySelector<HTMLElement>('.new-tab-tile')!;
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
    );

    expect(t.tiles()).toEqual(['Nnews.example', 'Ddocs.example']);
    expect(document.activeElement?.textContent).toBe('Nnews.example');
    expect(t.calls('browserHistory.removeTopSite')).toEqual([
      { url: 'https://github.com/x' },
    ]);
    expect(t.notices[0]?.text).toBe('Removed github.com from top sites');

    t.notices[0]!.action!.run();
    await flush();
    expect(t.calls('browserHistory.restoreTopSites')).toEqual([
      { urls: ['https://github.com/x'] },
    ]);
  });

  it('keeps a removed tile off until an answer after the removal came', async () => {
    let answer: Promise<NewTabSites> = Promise.resolve(SITES);
    const t = setUp(() => answer);
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    let resolve: (sites: NewTabSites) => void = () => undefined;
    answer = new Promise((done) => (resolve = done));
    t.root.querySelector<HTMLElement>('.new-tab-remove')!.click();
    await flush();
    // The host took it; its fresh answer is still on its way when the list redraws.
    t.view.render(blank(), CLOSED, true);
    expect(t.tiles()).toEqual(['Nnews.example', 'Ddocs.example']);
    resolve({ ...SITES, topSites: SITES.topSites.slice(1), removed: 1 });
    await flush();
    expect(t.tiles()).toEqual(['Nnews.example', 'Ddocs.example']);
  });

  it('draws again after a press that was cancelled', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const closedRows = () =>
      t.root.querySelectorAll(
        'section[aria-labelledby=new-tab-closed] .new-tab-row',
      );
    t.root.dispatchEvent(new Event('pointerdown'));
    t.view.render(blank(), CLOSED, true);
    expect(closedRows()).toHaveLength(0);
    document.dispatchEvent(new Event('pointercancel'));
    expect(closedRows()).toHaveLength(1);
  });

  it('sends the keyboard to the address when the last tile goes', async () => {
    const one = { ...SITES, topSites: SITES.topSites.slice(0, 1) };
    const t = setUp(() => Promise.resolve(one));
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const tile = t.root.querySelector<HTMLElement>('.new-tab-tile')!;
    tile.focus();
    t.root.querySelector<HTMLElement>('.new-tab-remove')!.click();

    expect(t.tiles()).toEqual([]);
    expect(t.focusAddress).toHaveBeenCalled();
  });

  it('offers to restore removed sites, and says what goes where when empty', async () => {
    const empty: NewTabSites = { topSites: [], removed: 2, bookmarks: [] };
    const t = setUp(() => Promise.resolve(empty));
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const texts = [...t.root.querySelectorAll('.new-tab-empty')]
      .filter((p) => !(p as HTMLElement).hidden)
      .map((p) => p.textContent);
    expect(texts).toEqual([
      'Sites you visit often show here.',
      'Bookmark a page with the star in the address bar.',
      'Tabs you close show here, to open again.',
    ]);
    const restore = [...t.root.querySelectorAll('button')].find((b) =>
      b.textContent.startsWith('Restore'),
    )!;
    expect(restore.textContent).toBe('Restore 2 removed sites');
    restore.click();
    await flush();
    expect(t.calls('browserHistory.restoreTopSites')).toEqual([{}]);
    // Restoring loads the tiles again.
    expect(t.calls('browserHistory.newTab')).toHaveLength(2);
  });

  it('shows what it had at once, then the new answer', async () => {
    let answer = SITES;
    const t = setUp(() => Promise.resolve(answer));
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    t.view.render(blank(), [], false);
    answer = { ...SITES, topSites: SITES.topSites.slice(1) };
    t.view.render(blank('tab-2'), [], true);

    expect(t.tiles()).toHaveLength(3);
    await flush();
    expect(t.tiles()).toHaveLength(2);
  });

  it('drops an answer that comes after the new tab was left', async () => {
    let resolve: (sites: NewTabSites) => void = () => undefined;
    const t = setUp(() => new Promise<NewTabSites>((done) => (resolve = done)));
    await flush();
    t.view.render(blank(), [], true);
    t.view.render(blank('tab-1', { url: 'https://a.example/' }), [], true);
    resolve(SITES);
    await flush();
    t.view.render(blank('tab-3'), [], true);

    expect(t.tiles()).toEqual([]);
  });

  it('says when the host does not answer, and tries again', async () => {
    let fail = true;
    const t = setUp(() =>
      fail ? Promise.reject(new Error('Offline.')) : Promise.resolve(SITES),
    );
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const problem = t.root.querySelector<HTMLElement>('.new-tab-problem-box')!;
    expect(problem.hidden).toBe(false);
    expect(problem.textContent).toContain('Offline.');

    fail = false;
    problem.querySelector('button')!.click();
    await flush();
    expect(problem.hidden).toBe(true);
    expect(t.tiles()).toHaveLength(3);
  });

  it('loads again when another window changes the tiles or bookmarks', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    t.event('topSites.changed');
    t.event('bookmarks.changed');
    t.event('pages.changed');
    expect(t.calls('browserHistory.newTab')).toHaveLength(3);

    t.view.render(blank(), [], false);
    t.event('topSites.changed');
    expect(t.calls('browserHistory.newTab')).toHaveLength(3);
  });

  it('moves among the tiles with the arrow keys', async () => {
    const t = setUp();
    await flush();
    t.view.render(blank(), [], true);
    await flush();
    const tiles = [...t.root.querySelectorAll<HTMLElement>('.new-tab-tile')];
    tiles[0]!.focus();
    const press = (key: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true }),
      );
    press('ArrowRight');
    expect(document.activeElement).toBe(tiles[1]);
    press('End');
    expect(document.activeElement).toBe(tiles[2]);
    press('Home');
    expect(document.activeElement).toBe(tiles[0]);
  });
});
