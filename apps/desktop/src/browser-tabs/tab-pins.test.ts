import { describe, expect, it, vi } from 'vitest';
import type { BrowserTab } from './browser-state.ts';
import { MAX_ENTRY_URL_LENGTH } from './closed-tabs.ts';
import { MAX_TABS } from './tab-list.ts';
import { parsePinnedTabs, pinnedToKeep, TabPins } from './tab-pins.ts';

const tab = (change: Partial<BrowserTab>): BrowserTab => ({
  id: 'tab-1',
  url: 'https://a.example/',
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
  pinned: true,
  pageId: undefined,
  asleep: false,
  ...change,
});

describe('parsePinnedTabs', () => {
  it('keeps web pages in well-named profiles only', () => {
    expect(
      parsePinnedTabs({
        tabs: [
          { url: 'https://a.example/', profile: 'personal' },
          { url: 'file:///etc/passwd', profile: 'personal' },
          { url: 'https://b.example/', profile: '../x' },
          { url: `https://c.example/${'a'.repeat(MAX_ENTRY_URL_LENGTH)}` },
          null,
          'https://d.example/',
        ],
      }),
    ).toEqual([{ url: 'https://a.example/', profile: 'personal' }]);
  });

  it('reads nothing from a broken file, and at most a window of tabs', () => {
    expect(parsePinnedTabs(undefined)).toEqual([]);
    expect(parsePinnedTabs({ tabs: 'x' })).toEqual([]);
    const many = Array.from({ length: MAX_TABS + 5 }, (_, i) => ({
      url: `https://a.example/${i}`,
      profile: 'personal',
    }));
    expect(parsePinnedTabs({ tabs: many })).toHaveLength(MAX_TABS);
  });
});

describe('pinnedToKeep', () => {
  it('keeps pinned tabs that show a page, in order', () => {
    expect(
      pinnedToKeep([
        tab({ url: 'https://b.example/', profile: 'p-work' }),
        tab({ url: 'https://c.example/', pinned: false }),
        tab({ url: '' }),
        tab({}),
      ]),
    ).toEqual([
      { url: 'https://b.example/', profile: 'p-work' },
      { url: 'https://a.example/', profile: 'personal' },
    ]);
  });
});

describe('TabPins', () => {
  it('saves only changes, and goes on when a save fails', () => {
    const save = vi.fn();
    const pins = new TabPins({
      load: () => ({
        tabs: [{ url: 'https://a.example/', profile: 'personal' }],
      }),
      save,
      known: () => true,
    });
    expect(pins.load()).toHaveLength(1);
    pins.keep([tab({})]);
    expect(save).not.toHaveBeenCalled();
    save.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    pins.keep([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(save).toHaveBeenCalledWith({ tabs: [] });
  });
});
