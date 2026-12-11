import { describe, expect, it } from 'vitest';
import {
  isExtensionPage,
  extensionIconUrl,
  extensionLabel,
  MAX_EXTENSIONS,
  MAX_FOLDER_LENGTH,
  parseExtensionAction,
  parseSavedExtensions,
  toolbarButtons,
} from './extensions.ts';

const ID = 'nngceckbapebfimnlniiiahkandclblb';
const OTHER = 'aeblfdkhhhdcdjpifhhbdiojplfjncoa';

describe('parseExtensionAction', () => {
  it('reads adding, turning on or off and removing in a user profile', () => {
    expect(parseExtensionAction({ type: 'add', profile: 'personal' })).toEqual({
      type: 'add',
      profile: 'personal',
    });
    expect(parseExtensionAction({ type: 'store', profile: 'p-1a' })).toEqual({
      type: 'store',
      profile: 'p-1a',
    });
    expect(
      parseExtensionAction({
        type: 'turn',
        profile: 'p-1a',
        folder: 'C:\\ext',
        on: false,
      }),
    ).toEqual({ type: 'turn', profile: 'p-1a', folder: 'C:\\ext', on: false });
    expect(
      parseExtensionAction({
        type: 'remove',
        profile: 'personal',
        folder: '/x',
      }),
    ).toEqual({ type: 'remove', profile: 'personal', folder: '/x' });
  });

  it('refuses agents’ own profile, unknown kinds and bad fields', () => {
    for (const value of [
      { type: 'add', profile: 'agent' },
      { type: 'store', profile: 'agent' },
      { type: 'add', profile: 'Not An Id' },
      { type: 'turn', profile: 'personal', folder: '/x' },
      { type: 'turn', profile: 'personal', folder: '/x', on: 'yes' },
      { type: 'remove', profile: 'personal', folder: '' },
      {
        type: 'remove',
        profile: 'personal',
        folder: 'x'.repeat(MAX_FOLDER_LENGTH + 1),
      },
      { type: 'reload', profile: 'personal', folder: '/x' },
      ['add'],
      null,
    ]) {
      expect(parseExtensionAction(value)).toBeUndefined();
    }
  });
});

describe('parseSavedExtensions', () => {
  it('keeps each user profile’s readable extensions, once per folder', () => {
    const saved = parseSavedExtensions({
      profiles: {
        personal: [
          {
            folder: '/bw',
            name: ' Bit\nwarden ',
            version: '2025.11.0',
            on: true,
          },
          { folder: '/bw', name: 'Again', version: '1', on: true },
          { folder: '/old', name: 'Old', version: '1', on: false },
          { folder: 42 },
          'nonsense',
        ],
        agent: [{ folder: '/agent', name: 'No', version: '1', on: true }],
        'p-work': [{ folder: '/w' }, { folder: '/s', store: true }],
        ['__proto__']: [{ folder: '/evil' }],
      },
    });
    expect(saved).toEqual({
      personal: [
        {
          folder: '/bw',
          store: false,
          name: 'Bit warden',
          version: '2025.11.0',
          on: true,
        },
        { folder: '/old', store: false, name: 'Old', version: '1', on: false },
      ],
      'p-work': [
        { folder: '/w', store: false, name: '', version: '', on: true },
        { folder: '/s', store: true, name: '', version: '', on: true },
      ],
    });
  });

  it('reads at most MAX_EXTENSIONS per profile, and nothing from a broken file', () => {
    const many = Array.from({ length: MAX_EXTENSIONS + 5 }, (_, i) => ({
      folder: `/e${i}`,
    }));
    const saved = parseSavedExtensions({ profiles: { personal: many } });
    expect(saved.personal).toHaveLength(MAX_EXTENSIONS);
    expect(parseSavedExtensions(undefined)).toEqual({});
    expect(parseSavedExtensions({ profiles: [] })).toEqual({});
  });
});

describe('extensionLabel', () => {
  it('is the name, or the folder’s last part before it loaded', () => {
    expect(extensionLabel({ name: 'Bitwarden', folder: '/x/bw' })).toBe(
      'Bitwarden',
    );
    expect(extensionLabel({ name: '', folder: 'C:\\Ext\\bitwarden\\' })).toBe(
      'bitwarden',
    );
  });
});

describe('toolbarButtons', () => {
  const state = {
    activeTabId: 7,
    actions: [
      {
        id: ID,
        title: 'Bitwarden',
        text: '',
        color: [23, 93, 220, 255],
        tabs: {
          7: { text: '3', title: 'Bitwarden: 3 logins', iconModified: 99 },
        },
      },
      { id: OTHER, title: 'Reader', color: '#ff0000', tabs: {} },
    ],
  };

  it('takes what an extension set for the tab over what it set for all', () => {
    expect(toolbarButtons(state, 7)).toEqual([
      {
        id: ID,
        title: 'Bitwarden: 3 logins',
        badge: '3',
        badgeColor: 'rgba(23, 93, 220, 1.00)',
        badgeText: '#fff',
        iconVersion: 99,
      },
      {
        id: OTHER,
        title: 'Reader',
        badge: '',
        badgeColor: 'rgba(255, 0, 0, 1.00)',
        badgeText: '#000',
        iconVersion: 0,
      },
    ]);
  });

  it('shows another tab the extension’s own settings', () => {
    expect(toolbarButtons(state, 8)[0]).toEqual({
      id: ID,
      title: 'Bitwarden',
      badge: '',
      badgeColor: 'rgba(23, 93, 220, 1.00)',
      badgeText: '#fff',
      iconVersion: 0,
    });
  });

  it('leaves out what it can’t read and cuts long words', () => {
    const buttons = toolbarButtons(
      {
        actions: [
          { id: 'not-an-extension-id', title: 'x' },
          { id: ID, title: 'T'.repeat(500), text: '12345', color: 'red;x' },
          null,
        ],
      },
      1,
    );
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.title).toHaveLength(200);
    expect(buttons[0]!.badge).toBe('1234');
    expect(buttons[0]!.badgeColor).toBe('');
    expect(buttons[0]!.badgeText).toBe('');
    expect(toolbarButtons(undefined, 1)).toEqual([]);
    expect(toolbarButtons({ actions: 'x' }, 1)).toEqual([]);
  });

  it('reads short colours and picks black text on a light badge', () => {
    const colorOf = (color: unknown) => {
      const [button] = toolbarButtons({ actions: [{ id: ID, color }] }, 1);
      return [button!.badgeColor, button!.badgeText];
    };
    expect(colorOf('#ff08')).toEqual(['rgba(255, 255, 0, 0.53)', '#000']);
    expect(colorOf('#000')).toEqual(['rgba(0, 0, 0, 1.00)', '#fff']);
    expect(colorOf('#12345')).toEqual(['', '']);
  });
});

describe('isExtensionPage', () => {
  it('tells an extension’s own pages from web pages', () => {
    expect(isExtensionPage(`chrome-extension://${ID}/popup.html`)).toBe(true);
    expect(isExtensionPage('https://example.com/')).toBe(false);
  });
});

describe('extensionIconUrl', () => {
  it('names the extension, tab, profile and icon version', () => {
    expect(extensionIconUrl({ id: ID, iconVersion: 5 }, 'p-work', 12)).toBe(
      `crx://extension-icon/${ID}/32/2?tabId=12&partition=p-work&t=5`,
    );
  });
});
