// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from '../../browser-tabs/browser-state.ts';
import type { ExtensionPress } from '../../browser-tabs/extension-channels.ts';
import type { BrowserExtensionsState } from '../../browser-tabs/extensions.ts';
import { buttonName, createExtensionButtons } from './extension-buttons.ts';

const BW = 'nngceckbapebfimnlniiiahkandclblb';
const READER = 'aeblfdkhhhdcdjpifhhbdiojplfjncoa';

const tab = (change: Partial<BrowserTab> = {}): BrowserTab => ({
  id: 'tab-1',
  url: 'https://site.example/login',
  title: 'Sign in',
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
  pageId: 7,
  asleep: false,
  audible: false,
  muted: false,
  ...change,
});

const running = (version = 1): BrowserExtensionsState => ({
  version,
  byProfile: {
    personal: [
      {
        folder: '/bw',
        store: false,
        name: 'Bitwarden',
        version: '1',
        on: true,
        problem: undefined,
      },
    ],
    'p-work': [
      {
        folder: '/bw',
        store: false,
        name: 'Bitwarden',
        version: '1',
        on: false,
        problem: undefined,
      },
    ],
  },
});

const actions = (badge: string) => ({
  activeTabId: 7,
  actions: [
    { id: BW, title: 'Bitwarden', tabs: { 7: { text: badge } } },
    { id: READER, title: 'Reader', tabs: {} },
  ],
});

/** `loaded`: what the first load of the extensions finds; by default it never answers and tests push. */
function setUp(loaded?: BrowserExtensionsState) {
  const root = document.createElement('div');
  document.body.append(root);
  let pushExtensions: (state: BrowserExtensionsState) => void = () => {};
  let changed: (() => void) | undefined;
  const answers: ((state: unknown) => void)[] = [];
  const presses: [string, ExtensionPress][] = [];
  const watched: string[] = [];
  const api = {
    getBrowserExtensions: vi.fn(() =>
      loaded
        ? Promise.resolve(loaded)
        : new Promise<BrowserExtensionsState>(() => undefined),
    ),
    onBrowserExtensions: (
      listener: (state: BrowserExtensionsState) => void,
    ) => {
      pushExtensions = listener;
      return () => undefined;
    },
    getExtensionButtons: vi.fn(
      () => new Promise<unknown>((resolve) => answers.push(resolve)),
    ),
    watchExtensionButtons: (profile: string, listener: () => void) => {
      watched.push(profile);
      changed = listener;
      return () => {
        watched.push(`stop ${profile}`);
      };
    },
    pressExtensionButton: vi.fn((profile: string, press: ExtensionPress) => {
      presses.push([profile, press]);
      return Promise.resolve();
    }),
  };
  const onError = vi.fn();
  const buttons = createExtensionButtons({ root, api, onError });
  return {
    root,
    api,
    buttons,
    presses,
    watched,
    onError,
    push: (state: BrowserExtensionsState) => pushExtensions(state),
    changed: () => changed?.(),
    answer: (state: unknown, at = answers.length - 1) => answers[at]!(state),
    names: () =>
      [...root.querySelectorAll('button')].map((b) =>
        b.getAttribute('aria-label'),
      ),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  document.body.replaceChildren();
});

describe('createExtensionButtons', () => {
  it('shows the buttons of the active tab’s profile, with this tab’s badge', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab());
    expect(t.watched).toEqual(['personal']);
    t.answer(actions('3'));
    await flush();
    expect(t.names()).toEqual(['Bitwarden (3)', 'Reader']);
    expect(t.root.hidden).toBe(false);
    const icon = t.root.querySelector('img')!;
    expect(icon.getAttribute('src')).toBe(
      `crx://extension-icon/${BW}/32/2?tabId=7&partition=personal&t=0`,
    );
    expect(icon.alt).toBe('');
  });

  it('shows none for agents’ tabs, tabs without a page or a profile without extensions', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab({ byAgent: true }));
    t.buttons.render(tab({ pageId: undefined }));
    t.buttons.render(tab({ profile: 'p-work' }));
    await flush();
    expect(t.api.getExtensionButtons).not.toHaveBeenCalled();
    expect(t.root.hidden).toBe(true);
    expect(t.names()).toEqual([]);
  });

  it('keeps a button in place when its badge changes, so focus stays', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab());
    t.answer(actions('1'));
    await flush();
    const first = t.root.querySelector('button')!;
    first.focus();
    t.changed();
    t.answer(actions('2'));
    await flush();
    expect(t.root.querySelector('button')).toBe(first);
    expect(document.activeElement).toBe(first);
    expect(t.names()).toEqual(['Bitwarden (2)', 'Reader']);
  });

  it('drops an older answer that lands after a newer one', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab());
    t.changed();
    t.answer(actions('new'), 1);
    t.answer(actions('old'), 0);
    await flush();
    expect(t.names()).toEqual(['Bitwarden (new)', 'Reader']);
  });

  it('stops following a profile the active tab left', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab());
    t.answer(actions('1'));
    await flush();
    t.buttons.render(tab({ byAgent: true }));
    expect(t.watched).toEqual(['personal', 'stop personal']);
    expect(t.root.hidden).toBe(true);
  });

  it('opens the popup or the menu for the tab shown, under the button', async () => {
    const t = setUp();
    t.push(running());
    t.buttons.render(tab());
    t.answer(actions(''));
    await flush();
    const button = t.root.querySelector('button')!;
    button.click();
    button.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true }));
    expect(
      t.presses.map(([profile, press]) => [
        profile,
        press.eventType,
        press.extensionId,
        press.tabId,
      ]),
    ).toEqual([
      ['personal', 'click', BW, 7],
      ['personal', 'contextmenu', BW, 7],
    ]);
    expect(t.presses[0]![1].anchorRect).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });

  it('loads which extensions run when it is made', async () => {
    const t = setUp(running());
    t.buttons.render(tab());
    await flush();
    expect(t.watched).toEqual(['personal']);
  });

  it('asks again when an extension starts or stops running', async () => {
    const t = setUp();
    t.buttons.render(tab());
    expect(t.watched).toEqual([]);
    t.push(running(2));
    expect(t.watched).toEqual(['personal']);
    t.push({ version: 3, byProfile: {} });
    t.answer(actions('1'), 0);
    await flush();
    expect(t.root.hidden).toBe(true);
  });

  it('follows the profile anew when its extensions change, in case main missed the first time', () => {
    const t = setUp();
    t.push(running(2));
    t.buttons.render(tab());
    t.push(running(3));
    expect(t.watched).toEqual(['personal', 'stop personal', 'personal']);
  });
});

describe('buttonName', () => {
  it('reads out the badge after the title', () => {
    const button = {
      id: BW,
      title: 'Bitwarden',
      badgeColor: '',
      badgeText: '',
      iconVersion: 0,
    };
    expect(buttonName({ ...button, badge: '3' })).toBe('Bitwarden (3)');
    expect(buttonName({ ...button, badge: '' })).toBe('Bitwarden');
  });
});
