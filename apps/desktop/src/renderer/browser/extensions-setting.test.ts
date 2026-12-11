// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserExtension,
  BrowserExtensionsState,
  ExtensionAction,
} from '../../browser-tabs/extensions.ts';
import type { BrowserProfiles } from '../../browser-tabs/profiles.ts';
import {
  agentsNote,
  extensionDetail,
  mountExtensionsSetting,
} from './extensions-setting.ts';

const bitwarden: BrowserExtension = {
  folder: '/ext/bitwarden',
  store: false,
  name: 'Bitwarden',
  version: '2025.11.0',
  on: true,
  problem: undefined,
};

const profiles = (agentProfile = 'agent'): BrowserProfiles => ({
  version: 1,
  profiles: [
    { id: 'personal', name: 'Personal' },
    { id: 'p-work', name: 'Work' },
  ],
  agentProfile,
  siteRules: [],
});

const extensions = (version = 1): BrowserExtensionsState => ({
  version,
  byProfile: { personal: [bitwarden] },
});

function setUp(refuse?: Error) {
  const root = document.createElement('div');
  document.body.append(root);
  const acts: ExtensionAction[] = [];
  let pushExtensions: (state: BrowserExtensionsState) => void = () => {};
  const api = {
    getBrowserExtensions: vi.fn(() => Promise.resolve(extensions())),
    onBrowserExtensions: (
      listener: (state: BrowserExtensionsState) => void,
    ) => {
      pushExtensions = listener;
      return () => undefined;
    },
    browserExtensionAction: vi.fn((action: ExtensionAction) => {
      acts.push(action);
      return refuse ? Promise.reject(refuse) : Promise.resolve();
    }),
    getBrowserProfiles: vi.fn(() => Promise.resolve(profiles())),
    onBrowserProfiles: () => () => undefined,
  };
  const opened: string[] = [];
  const part = mountExtensionsSetting(root, api, (view) => opened.push(view));
  part.show?.();
  const named = (name: string) =>
    root.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
  return {
    root,
    acts,
    opened,
    named,
    push: (state: BrowserExtensionsState) => pushExtensions(state),
    text: () => root.textContent ?? '',
    error: () => root.querySelector<HTMLElement>('[role="alert"]')!,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

afterEach(() => {
  document.body.replaceChildren();
});

describe('mountExtensionsSetting', () => {
  it('lists each profile’s extensions, with a way to add one to each', async () => {
    const t = setUp();
    await flush();
    const personal = t.named('Extensions in Personal');
    expect(personal.textContent).toContain('Bitwarden');
    expect(personal.textContent).toContain('Version 2025.11.0');
    expect(t.named('Extensions in Work').hidden).toBe(true);
    expect(t.text()).toContain('None yet.');
    t.named('Add extension to Work').click();
    expect(t.acts).toEqual([{ type: 'add', profile: 'p-work' }]);
  });

  it('opens the Chrome Web Store in a profile, then the browser', async () => {
    const t = setUp();
    await flush();
    t.named('Open the Chrome Web Store in Work').click();
    expect(t.acts).toEqual([{ type: 'store', profile: 'p-work' }]);
    await flush();
    expect(t.opened).toEqual(['browser']);
  });

  it('turns an extension off with its switch, and removes it', async () => {
    const t = setUp();
    await flush();
    const box = t.root.querySelector<HTMLInputElement>(
      '.settings-extension input[type="checkbox"]',
    )!;
    expect(box.checked).toBe(true);
    box.click();
    t.named('Remove Bitwarden').click();
    expect(t.acts).toEqual([
      {
        type: 'turn',
        profile: 'personal',
        folder: '/ext/bitwarden',
        on: false,
      },
      { type: 'remove', profile: 'personal', folder: '/ext/bitwarden' },
    ]);
  });

  it('puts a refused switch back and says why', async () => {
    const t = setUp(new Error('Disk full'));
    await flush();
    const box = t.root.querySelector<HTMLInputElement>(
      '.settings-extension input[type="checkbox"]',
    )!;
    box.click();
    await flush();
    expect(box.checked).toBe(true);
    expect(t.error().hidden).toBe(false);
    expect(t.error().textContent).toBe('Disk full');
  });

  it('waits to redraw while a control in the list has focus, then keeps it there after the user’s own change', async () => {
    const t = setUp();
    await flush();
    const add = t.named('Add extension to Personal');
    add.focus();
    t.push({
      version: 2,
      byProfile: {
        personal: [
          bitwarden,
          { ...bitwarden, folder: '/ext/reader', name: 'Reader' },
        ],
      },
    });
    expect(t.named('Add extension to Personal')).toBe(add);
    add.click();
    await flush();
    expect(t.named('Extensions in Personal').textContent).toContain('Reader');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Add extension to Personal',
    );
  });
});

describe('extensionDetail', () => {
  it('says the version, that it is off, or why it did not load', () => {
    expect(extensionDetail(bitwarden)).toBe('Version 2025.11.0');
    expect(extensionDetail({ ...bitwarden, on: false })).toBe(
      'Version 2025.11.0 · Off',
    );
    expect(extensionDetail({ ...bitwarden, version: '', on: false })).toBe(
      'Off',
    );
    expect(extensionDetail({ ...bitwarden, problem: 'No manifest' })).toBe(
      'Didn’t load: No manifest',
    );
    expect(extensionDetail({ ...bitwarden, store: true })).toBe(
      'Version 2025.11.0 · Chrome Web Store',
    );
    expect(extensionDetail({ ...bitwarden, store: true, on: false })).toBe(
      'Version 2025.11.0 · Chrome Web Store · Off',
    );
  });
});

describe('agentsNote', () => {
  it('speaks only for the profile agents browse in', () => {
    expect(agentsNote(profiles('personal'), 'personal')).toContain(
      'Agents browse in this profile too',
    );
    expect(agentsNote(profiles('personal'), 'p-work')).toBe('');
    expect(agentsNote(profiles(), 'personal')).toBe('');
  });
});
