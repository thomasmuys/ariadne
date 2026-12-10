// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserAction,
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { createBrowserView } from './browser-view.ts';

const tab = (id: string, change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  byAgent: false,
  ...change,
});

function setUp(initial: BrowserState) {
  const root = document.createElement('section');
  document.body.append(root);
  const sent: BrowserAction[] = [];
  let push: (state: BrowserState) => void = () => undefined;
  let focusAddress: () => void = () => undefined;
  const api = {
    getBrowserState: vi.fn(() => Promise.resolve(initial)),
    onBrowserState: (listener: (state: BrowserState) => void) => {
      push = listener;
      return () => undefined;
    },
    browserAction: (action: BrowserAction) => {
      sent.push(action);
      return Promise.resolve();
    },
    onBrowserFocusAddress: (listener: () => void) => {
      focusAddress = listener;
      return () => undefined;
    },
    // Clipping has its own tests (clip-panel.test.ts).
    call: vi.fn(),
    readClip: vi.fn(),
  };
  const clip = {
    pages: () => [],
    currentPage: () => undefined,
    project: () => undefined,
    onPageCreated: vi.fn(),
    openPage: vi.fn(),
  };
  const view = createBrowserView({ root, api, clip, onError: vi.fn() });
  const address = root.querySelector<HTMLInputElement>('.browser-address')!;
  const buttonNamed = (name: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent === name)!;
  return {
    root,
    view,
    sent,
    address,
    buttonNamed,
    push: (state: BrowserState) => push(state),
    focusAddress: () => focusAddress(),
    tabs: () =>
      [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
    acts: () => sent.filter((a) => a.type !== 'layout'),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  // happy-dom has no layout; give the page area a size.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 240, y: 80, width: 800, height: 600 }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('browser view', () => {
  it('opens a first tab when shown with none', async () => {
    const ui = setUp({ version: 0, tabs: [], activeId: undefined });
    ui.view.show();
    await flush();
    expect(ui.acts()).toEqual([{ type: 'open' }]);
    ui.push({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    expect(ui.tabs()).toEqual(['New tab']);
    expect(document.activeElement).toBe(ui.address);
  });

  it('loads what is typed in the address bar in the active tab', async () => {
    const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    ui.view.show();
    await flush();
    ui.address.value = 'example.com';
    ui.address.dispatchEvent(new Event('input'));
    ui.root.querySelector('form')!.requestSubmit();
    expect(ui.acts()).toEqual([
      { type: 'navigate', id: 'tab-1', text: 'example.com' },
    ]);
  });

  it('keeps typed text when the tab changes under it', async () => {
    const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    ui.view.show();
    await flush();
    ui.address.value = 'half typ';
    ui.address.dispatchEvent(new Event('input'));
    ui.push({
      version: 2,
      tabs: [tab('tab-1', { url: 'https://a.example/', title: 'A' })],
      activeId: 'tab-1',
    });
    expect(ui.address.value).toBe('half typ');
    expect(ui.tabs()).toEqual(['A']);
    ui.address.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ui.address.value).toBe('https://a.example/');
  });

  it('ignores a state older than the one it shows', async () => {
    const ui = setUp({
      version: 5,
      tabs: [tab('tab-1', { title: 'New' })],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    ui.push({
      version: 4,
      tabs: [tab('tab-1', { title: 'Old' })],
      activeId: 'tab-1',
    });
    expect(ui.tabs()).toEqual(['New']);
  });

  it('steers the active tab and enables only what it can do', async () => {
    const ui = setUp({
      version: 1,
      tabs: [
        tab('tab-1', {
          url: 'https://a.example/',
          canGoBack: true,
          loading: true,
        }),
      ],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    expect(ui.buttonNamed('Forward').disabled).toBe(true);
    ui.buttonNamed('Back').click();
    ui.buttonNamed('Stop').click();
    expect(ui.acts()).toEqual([
      { type: 'back', id: 'tab-1' },
      { type: 'stop', id: 'tab-1' },
    ]);
  });

  it('switches and closes tabs', async () => {
    const ui = setUp({
      version: 1,
      tabs: [tab('tab-1', { title: 'A' }), tab('tab-2', { title: 'B' })],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    const [first] = ui.root.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    first!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    ui.root
      .querySelector<HTMLButtonElement>('[aria-label="Close tab, B"]')!
      .click();
    expect(ui.acts()).toEqual([
      { type: 'select', id: 'tab-2' },
      { type: 'close', id: 'tab-2' },
    ]);
  });

  it('marks the tabs an agent opened', async () => {
    const ui = setUp({
      version: 1,
      tabs: [tab('tab-1', { title: 'Mine' })],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    ui.push({
      version: 2,
      tabs: [
        tab('tab-1', { title: 'Mine' }),
        tab('tab-2', {
          title: 'Docs',
          url: 'https://docs.example/',
          byAgent: true,
        }),
      ],
      activeId: 'tab-1',
    });
    expect(ui.tabs()).toEqual(['Mine', 'AgentDocs']);
    const docs = ui.root.querySelectorAll<HTMLElement>('[role="tab"]')[1]!;
    expect(docs.title).toBe('Opened by an agent: Docs\nhttps://docs.example/');
  });

  it('places the page while shown and hides it under a menu or when left', async () => {
    const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    ui.view.show();
    await flush();
    const layouts = () => ui.sent.filter((a) => a.type === 'layout');
    expect(layouts().at(-1)).toEqual({
      type: 'layout',
      shown: true,
      bounds: { x: 240, y: 80, width: 800, height: 600 },
    });
    const menu = document.createElement('div');
    menu.className = 'menu';
    document.body.append(menu);
    await flush();
    expect(layouts().at(-1)).toEqual({ type: 'layout', shown: true });
    menu.hidden = true;
    await flush();
    expect(
      layouts().at(-1)?.type === 'layout' && layouts().at(-1),
    ).toHaveProperty('bounds');
    ui.view.hide();
    expect(layouts().at(-1)).toEqual({ type: 'layout', shown: false });
  });

  it('stops the page above a notice floating over it', async () => {
    const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    const notice = document.createElement('p');
    notice.id = 'notice';
    notice.hidden = true;
    document.body.append(notice);
    notice.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 260, y: 620, width: 300, height: 40 });
    ui.view.show();
    await flush();
    const bounds = () => {
      const last = ui.sent.filter((a) => a.type === 'layout').at(-1);
      return last?.type === 'layout' ? last.bounds : undefined;
    };
    expect(bounds()).toEqual({ x: 240, y: 80, width: 800, height: 600 });
    notice.hidden = false;
    await flush();
    expect(bounds()).toEqual({ x: 240, y: 80, width: 800, height: 528 });
    notice.hidden = true;
    await flush();
    expect(bounds()).toEqual({ x: 240, y: 80, width: 800, height: 600 });
  });

  it('says why a page did not load and offers to reload it', async () => {
    const ui = setUp({
      version: 1,
      tabs: [
        tab('tab-1', {
          url: 'https://a.example/',
          error: 'ERR_NAME_NOT_RESOLVED',
        }),
      ],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    expect(ui.root.querySelector('.browser-message')?.textContent).toContain(
      "This page didn't load: ERR_NAME_NOT_RESOLVED.",
    );
    ui.root
      .querySelector<HTMLButtonElement>('.browser-message button')!
      .click();
    expect(ui.acts()).toEqual([{ type: 'reload', id: 'tab-1' }]);
  });

  it('puts the cursor in the address bar when a page asks', async () => {
    const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
    ui.focusAddress();
    expect(document.activeElement).not.toBe(ui.address);
    ui.view.show();
    await flush();
    ui.focusAddress();
    expect(document.activeElement).toBe(ui.address);
  });
});
