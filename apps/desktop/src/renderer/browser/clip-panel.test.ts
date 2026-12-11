// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserTab,
  ClipRequest,
  PageClip,
} from '../../browser-tabs/browser-state.ts';
import { createClipPanel } from './clip-panel.ts';

const PAGE_A = '7d9e0a52-5f43-4d38-9a43-3b0d8f0a1c11';
const PAGE_B = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const NEW_PAGE = '9a8b7c6d-5e4f-4a3b-9c1d-0e1f2a3b4c5e';

const page = (id: string, title: string, updatedAt: string): Page => ({
  id,
  title,
  parentId: null,
  projectId: null,
  position: 0,
  isTemplate: false,
  isDatabase: false,
  icon: '',
  updatedAt,
});

const TAB: BrowserTab = {
  id: 'tab-1',
  url: 'https://maps.example/guide',
  title: 'Map guide',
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
};

function setUp(options: { current?: string; tab?: BrowserTab } = {}) {
  const panel = document.createElement('aside');
  panel.id = 'clip';
  const toggle = document.createElement('button');
  document.body.append(toggle, panel);
  const pages = [
    page(PAGE_A, 'Maps research', '2026-12-01T00:00:00.000Z'),
    page(PAGE_B, 'Reading list', '2026-12-05T00:00:00.000Z'),
  ];
  const calls: [string, unknown][] = [];
  let answer: PageClip = { ...TAB, markdown: 'Some text', truncated: false };
  const reads: ClipRequest[] = [];
  let fail: Error | undefined;
  /** Calls that succeed before `fail` applies. */
  let failAfter = 0;
  const api = {
    call: vi.fn((method: string, params: unknown) => {
      calls.push([method, params]);
      if (fail && calls.length > failAfter) return Promise.reject(fail);
      if (method === 'pages.create') {
        return Promise.resolve(
          page(NEW_PAGE, 'Tides', '2026-12-10T00:00:00.000Z'),
        );
      }
      return Promise.resolve({});
    }),
    readClip: vi.fn((request: ClipRequest) => {
      reads.push(request);
      return Promise.resolve(answer);
    }),
  };
  const openPage = vi.fn();
  const onPageCreated = vi.fn();
  let tab: BrowserTab | undefined = options.tab ?? TAB;
  const clip = createClipPanel({
    panel,
    toggle,
    // The fake answers only what the panel asks for.
    api: api as unknown as Parameters<typeof createClipPanel>[0]['api'],
    pages: () => pages,
    currentPage: () => options.current,
    project: () => undefined,
    onPageCreated,
    openPage,
    activeTab: () => tab,
  });
  const button = (name: string) =>
    [...panel.querySelectorAll('button')].find((b) => b.textContent === name)!;
  const find = panel.querySelector<HTMLInputElement>('input')!;
  return {
    clip,
    panel,
    toggle,
    find,
    calls,
    reads,
    openPage,
    onPageCreated,
    button,
    options: () =>
      [...panel.querySelectorAll('[role="option"]')].map(
        (o) =>
          `${o.textContent}${o.getAttribute('aria-selected') === 'true' ? ' *' : ''}`,
      ),
    status: () => panel.querySelector('.clip-status span')!.textContent,
    answer: (next: Partial<PageClip>) => (answer = { ...answer, ...next }),
    fail: (error: Error, after = 0) => {
      fail = error;
      failAfter = after;
    },
    setTab: (next: BrowserTab | undefined) => {
      tab = next;
      clip.render();
    },
    type: (text: string) => {
      find.value = text;
      find.dispatchEvent(new Event('input'));
    },
    key: (key: string) =>
      find.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => document.body.replaceChildren());

describe('clip panel', () => {
  it('opens from its button with the page open behind the browser chosen', () => {
    const ui = setUp({ current: PAGE_A });
    expect(ui.panel.hidden).toBe(true);
    ui.toggle.click();
    expect(ui.panel.hidden).toBe(false);
    expect(ui.toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(ui.find);
    expect(ui.options()).toEqual(['Maps research *', 'Reading list']);
  });

  it('clips the selection into the chosen page and offers to open it', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.key('ArrowDown');
    expect(ui.options()).toEqual(['Reading list', 'Maps research *']);
    ui.button('Clip selection').focus();
    ui.button('Clip selection').click();
    expect(ui.status()).toBe('Clipping…');
    // Busy, but still focusable: focus stays on the button pressed.
    expect(ui.button('Clip article').getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(document.activeElement).toBe(ui.button('Clip selection'));
    ui.button('Clip article').click();
    await flush();
    expect(ui.reads).toEqual([{ id: 'tab-1', mode: 'selection' }]);
    expect(ui.calls).toEqual([
      [
        'clips.text',
        {
          pageId: PAGE_A,
          url: TAB.url,
          title: TAB.title,
          markdown: 'Some text',
        },
      ],
    ]);
    expect(ui.status()).toBe('Clipped the selection to “Maps research”.');
    ui.button('Open page').click();
    expect(ui.openPage).toHaveBeenCalledWith(PAGE_A);
    // The page just clipped to comes first next time.
    expect(ui.options()).toEqual(['Maps research *', 'Reading list']);
  });

  it('says when there is no selection, and adds nothing', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.answer({ markdown: '' });
    ui.button('Clip selection').click();
    await flush();
    expect(ui.status()).toBe('Select some text on the page first.');
    expect(ui.calls).toEqual([]);
    expect(ui.button('Open page').hidden).toBe(true);
  });

  it('saves a link card with the tab’s address and title', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.button('Save link').click();
    await flush();
    expect(ui.reads).toEqual([]);
    expect(ui.calls).toEqual([
      ['clips.link', { pageId: PAGE_B, url: TAB.url, title: TAB.title }],
    ]);
    expect(ui.status()).toBe('Saved the link to “Reading list”.');
  });

  it('makes a new page with the typed title, then keeps it chosen', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.type('Tides');
    expect(ui.options()).toEqual(['New page “Tides” *']);
    ui.answer({ truncated: true });
    ui.button('Clip article').click();
    await flush();
    expect(ui.calls.map(([method]) => method)).toEqual([
      'pages.create',
      'clips.text',
    ]);
    expect(ui.calls[0]![1]).toEqual({ title: 'Tides', projectId: null });
    expect(ui.onPageCreated).toHaveBeenCalled();
    expect(ui.status()).toBe(
      'Clipped the start of the article to “Tides”. The rest is too long for one clip.',
    );
    expect(ui.find.value).toBe('');
    // Listed before the sidebar has it, so the next clip goes there too.
    expect(ui.options()[0]).toBe('Tides *');
  });

  it('says when the new page was made but the clip failed', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.type('Tides');
    ui.fail(new Error('bad_request: That is too much to clip at once.'), 1);
    ui.button('Clip article').click();
    await flush();
    expect(ui.status()).toBe(
      'Made “Tides”, but the clip failed: That is too much to clip at once.',
    );
    expect(ui.button('Open page').hidden).toBe(false);
  });

  it('says when the selection is too long to clip', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.answer({ markdown: '', truncated: true });
    ui.button('Clip selection').click();
    await flush();
    expect(ui.status()).toBe('That is too long to clip at once.');
  });

  it('says what went wrong', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.fail(
      new Error(
        "Error invoking remote method 'ariadne:rpc': Error: bad_request: Page not found",
      ),
    );
    ui.button('Save link').click();
    await flush();
    expect(ui.status()).toBe('Page not found');
  });

  it('can clip nothing from a tab without a page', () => {
    const ui = setUp();
    ui.clip.show();
    ui.setTab({ ...TAB, url: '' });
    expect(ui.button('Clip selection').disabled).toBe(true);
    ui.setTab({ ...TAB, error: 'Not found' });
    expect(ui.button('Save link').disabled).toBe(true);
    ui.setTab(TAB);
    expect(ui.button('Save link').disabled).toBe(false);
  });

  it('closes on Escape and gives focus back to its button', () => {
    const ui = setUp();
    ui.toggle.click();
    ui.key('Escape');
    expect(ui.panel.hidden).toBe(true);
    expect(ui.toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(ui.toggle);
  });

  it('keeps a late answer from replacing a newer one', async () => {
    const ui = setUp();
    ui.clip.show();
    ui.button('Save link').click();
    ui.clip.hide();
    await flush();
    ui.clip.show();
    expect(ui.status()).toBe('');
  });
});
