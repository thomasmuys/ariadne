// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserAction,
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import type {
  BrowserProfiles,
  ProfileAction,
} from '../../browser-tabs/profiles.ts';
import { createBrowserView } from './browser-view.ts';

const ONE_PROFILE: BrowserProfiles = {
  version: 0,
  profiles: [{ id: 'personal', name: 'Personal' }],
};
const TWO_PROFILES: BrowserProfiles = {
  version: 1,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-1', name: 'Studio' },
  ],
};

const tab = (id: string, change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  byAgent: false,
  profile: 'personal',
  zoom: 100,
  found: undefined,
  ...change,
});

function setUp(initial: BrowserState) {
  const root = document.createElement('section');
  document.body.append(root);
  const sent: BrowserAction[] = [];
  let push: (state: BrowserState) => void = () => undefined;
  let focusAddress: () => void = () => undefined;
  let openFind: () => void = () => undefined;
  let pushProfiles: (profiles: BrowserProfiles) => void = () => undefined;
  const profileActs: ProfileAction[] = [];
  const api = {
    getBrowserProfiles: vi.fn(() => Promise.resolve(ONE_PROFILE)),
    onBrowserProfiles: (listener: (profiles: BrowserProfiles) => void) => {
      pushProfiles = listener;
      return () => undefined;
    },
    browserProfileAction: (action: ProfileAction) => {
      profileActs.push(action);
      return 'name' in action && action.name === 'Taken'
        ? Promise.reject(new Error('There is already a profile called Taken.'))
        : Promise.resolve();
    },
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
    onBrowserFind: (listener: () => void) => {
      openFind = listener;
      return () => undefined;
    },
    // Clipping has its own tests (clip-panel.test.ts).
    call: vi.fn(),
    readClip: vi.fn(),
    // Downloads have their own tests (downloads-menu.test.ts).
    getDownloads: vi.fn(() =>
      Promise.resolve({
        version: 0,
        folder: '/home/me/Downloads',
        defaultFolder: true,
        downloads: [],
      }),
    ),
    onDownloads: () => () => undefined,
    downloadAction: vi.fn(() => Promise.resolve()),
  };
  const clip = {
    pages: () => [],
    currentPage: () => undefined,
    project: () => undefined,
    onPageCreated: vi.fn(),
    openPage: vi.fn(),
  };
  const view = createBrowserView({
    root,
    api,
    clip,
    openSettings: vi.fn(),
    onNotice: vi.fn(),
    onError: vi.fn(),
  });
  const address = root.querySelector<HTMLInputElement>('.browser-address')!;
  /** A button by its accessible name: its `aria-label`, else its text. */
  const buttonNamed = (name: string) =>
    [...root.querySelectorAll('button')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
    )!;
  return {
    root,
    view,
    sent,
    address,
    buttonNamed,
    push: (state: BrowserState) => push(state),
    pushProfiles: (profiles: BrowserProfiles) => pushProfiles(profiles),
    profileActs,
    focusAddress: () => focusAddress(),
    openFind: () => openFind(),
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
    ui.root.querySelector<HTMLFormElement>('.browser-bar')!.requestSubmit();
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

  it('opens the find bar on Ctrl+F and closes it on leaving', async () => {
    const page = tab('tab-1', { url: 'https://a.example/' });
    const ui = setUp({ version: 1, tabs: [page], activeId: 'tab-1' });
    const find = ui.root.querySelector<HTMLElement>('.browser-find')!;
    ui.openFind();
    expect(find.hidden).toBe(true);
    ui.view.show();
    await flush();
    ui.openFind();
    expect(find.hidden).toBe(false);
    expect(document.activeElement).toBe(find.querySelector('input'));
    ui.view.hide();
    expect(find.hidden).toBe(true);
  });

  it('shows a zoom other than 100% and resets it', async () => {
    const page = tab('tab-1', { url: 'https://a.example/' });
    const ui = setUp({ version: 1, tabs: [page], activeId: 'tab-1' });
    ui.view.show();
    await flush();
    const zoom = ui.root.querySelector<HTMLButtonElement>('.browser-zoom')!;
    expect(zoom.hidden).toBe(true);
    ui.push({ version: 2, tabs: [{ ...page, zoom: 125 }], activeId: 'tab-1' });
    expect(zoom.hidden).toBe(false);
    expect(zoom.textContent).toBe('125%');
    zoom.focus();
    zoom.click();
    expect(ui.acts().at(-1)).toEqual({
      type: 'zoom',
      id: 'tab-1',
      change: 'reset',
    });
    expect(document.activeElement).toBe(ui.address);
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

  it('draws the toolbar as named icon buttons with tooltips', async () => {
    const ui = setUp({
      version: 1,
      tabs: [tab('tab-1', { url: 'https://a.example/', loading: true })],
      activeId: 'tab-1',
    });
    ui.view.show();
    await flush();
    for (const name of ['New tab', 'Back', 'Forward', 'Stop']) {
      const named = ui.buttonNamed(name);
      expect(named.textContent).toBe('');
      expect(named.title.startsWith(name)).toBe(true);
      expect(named.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
        'true',
      );
    }
    expect(ui.buttonNamed('Back').title).toBe('Back (Alt+Left)');
    expect(ui.address.classList.contains('field')).toBe(true);
    const stop = ui.buttonNamed('Stop');
    ui.push({
      version: 2,
      tabs: [tab('tab-1', { url: 'https://a.example/' })],
      activeId: 'tab-1',
    });
    // The same button turns back into Reload, so focus stays on it.
    expect(stop.getAttribute('aria-label')).toBe('Reload');
    expect(stop.title).toBe('Reload (Ctrl+R)');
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

  describe('profiles', () => {
    const menuButton = (ui: ReturnType<typeof setUp>) =>
      ui.root.querySelector<HTMLButtonElement>('[aria-haspopup]')!;

    it('names each tab’s profile once there are two', async () => {
      const ui = setUp({
        version: 1,
        tabs: [
          tab('tab-1', { title: 'Mail' }),
          tab('tab-2', { title: 'Mail', profile: 'p-1' }),
        ],
        activeId: 'tab-2',
      });
      ui.view.show();
      await flush();
      expect(ui.tabs()).toEqual(['Mail', 'Mail']);
      expect(menuButton(ui).textContent).toBe('Personal ▾');
      ui.pushProfiles(TWO_PROFILES);
      expect(ui.tabs()).toEqual(['PersonalMail', 'StudioMail']);
      // New tabs open in the active tab's profile.
      expect(menuButton(ui).textContent).toBe('Studio ▾');
      const studio = ui.root.querySelectorAll<HTMLElement>('[role="tab"]')[1]!;
      expect(studio.title).toBe('Mail\nStudio profile');
      // An older answer to the first load does not undo the push.
      ui.pushProfiles(ONE_PROFILE);
      expect(ui.tabs()).toEqual(['PersonalMail', 'StudioMail']);
    });

    it('opens a new tab in the profile picked, and hides the page meanwhile', async () => {
      const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
      ui.view.show();
      await flush();
      ui.pushProfiles(TWO_PROFILES);
      menuButton(ui).click();
      await flush();
      const layouts = ui.sent.filter((a) => a.type === 'layout');
      expect(layouts.at(-1)).toEqual({ type: 'layout', shown: true });
      ui.buttonNamed('Studio').click();
      expect(ui.acts()).toEqual([{ type: 'open', profile: 'p-1' }]);
      expect(
        ui.root.querySelector<HTMLElement>('.browser-profiles')!.hidden,
      ).toBe(true);
    });

    it('adds, renames and deletes profiles, and says why one was refused', async () => {
      const ui = setUp({ version: 1, tabs: [tab('tab-1')], activeId: 'tab-1' });
      ui.view.show();
      await flush();
      ui.pushProfiles(TWO_PROFILES);
      menuButton(ui).click();
      const name = ui.root.querySelector<HTMLInputElement>(
        '.browser-profile-add input',
      )!;
      name.value = 'Taken';
      ui.root
        .querySelector<HTMLFormElement>('.browser-profile-add')!
        .requestSubmit();
      await flush();
      const alert = ui.root.querySelector<HTMLElement>('[role="alert"]')!;
      expect(alert.textContent).toBe(
        'There is already a profile called Taken.',
      );
      expect(name.value).toBe('Taken');
      name.value = 'Club';
      ui.root
        .querySelector<HTMLFormElement>('.browser-profile-add')!
        .requestSubmit();
      await flush();
      expect(alert.hidden).toBe(true);
      expect(name.value).toBe('');

      ui.root
        .querySelector<HTMLButtonElement>('[aria-label="Rename, Studio"]')!
        .click();
      const field = ui.root.querySelector<HTMLInputElement>(
        '[aria-label="Name of Studio"]',
      )!;
      expect(document.activeElement).toBe(field);
      field.value = 'Studio work';
      // A change pushed meanwhile leaves the field being typed in.
      ui.pushProfiles({ ...TWO_PROFILES, version: 2 });
      expect(field.hidden).toBe(false);
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

      // A refused rename gives the typed name back.
      ui.root
        .querySelector<HTMLButtonElement>('[aria-label="Rename, Studio"]')!
        .click();
      field.value = 'Taken';
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await flush();
      expect(field.hidden).toBe(false);
      expect(field.value).toBe('Taken');
      expect(alert.textContent).toContain('already a profile');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      const remove = ui.root.querySelector<HTMLButtonElement>(
        '[aria-label="Delete, Studio"]',
      )!;
      remove.click();
      // The first press only arms the button.
      expect(ui.profileActs).toHaveLength(4);
      remove.click();
      expect(ui.profileActs).toEqual([
        { type: 'create', name: 'Taken' },
        { type: 'create', name: 'Club' },
        { type: 'rename', id: 'p-1', name: 'Studio work' },
        { type: 'rename', id: 'p-1', name: 'Taken' },
        { type: 'delete', id: 'p-1' },
      ]);
      expect(
        ui.root.querySelector('[aria-label="Delete, Personal"]'),
      ).toBeNull();
    });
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
