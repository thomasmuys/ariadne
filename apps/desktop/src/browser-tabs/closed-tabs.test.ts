import { describe, expect, it } from 'vitest';
import type { BrowserTab } from './browser-state.ts';
import {
  ClosedTabs,
  closedHistory,
  MAX_CLOSED_ENTRIES,
  MAX_CLOSED_TABS,
  MAX_ENTRY_URL_LENGTH,
  MAX_PAGE_STATE_LENGTH,
  MAX_TAB_STATE_LENGTH,
} from './closed-tabs.ts';

const tab = (url: string, profile = 'personal'): BrowserTab => ({
  id: 'tab-1',
  url,
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: undefined,
  certificate: undefined,
  byAgent: false,
  profile,
  zoom: 100,
  found: undefined,
  permission: undefined,
  signIn: undefined,
  pinned: false,
  pageId: undefined,
  asleep: false,
  audible: false,
  muted: false,
});

const page = (url: string) => ({
  entries: [{ url, title: url }],
  index: 0,
});

describe('ClosedTabs', () => {
  it('gives back the tab closed last, keeping 20 at most', () => {
    const closed = new ClosedTabs();
    for (let at = 0; at < MAX_CLOSED_TABS + 5; at++) {
      const url = `https://example.com/${at}`;
      closed.remember(tab(url), at, page(url));
    }
    expect(closed.size).toBe(MAX_CLOSED_TABS);
    const last = closed.takeLast()!;
    expect(last.place).toBe(MAX_CLOSED_TABS + 4);
    expect(last.history.entries[0]?.url).toBe('https://example.com/24');
    closed.putBack(last);
    expect(closed.takeLast()).toEqual(last);
  });

  it('keeps no tab without a web page, and forgets a deleted profile’s', () => {
    const closed = new ClosedTabs();
    closed.remember(tab(''), 0, undefined);
    expect(closed.size).toBe(0);
    closed.remember(tab('https://a.example/', 'p-work'), 0, undefined);
    closed.remember(tab('https://b.example/'), 1, undefined);
    closed.dropProfile('p-work');
    expect(closed.takeLast()?.history.entries[0]?.url).toBe(
      'https://b.example/',
    );
    expect(closed.takeLast()).toBeUndefined();
  });
});

describe('closedHistory', () => {
  it('keeps web pages only, pointing at the one shown', () => {
    const entries = [
      { url: 'https://a.example/', title: 'A' },
      { url: 'chrome-error://chromewebdata/', title: '' },
      { url: 'https://b.example/', title: 'B', pageState: 'state' },
      { url: 'https://c.example/', title: 'C' },
    ];
    expect(closedHistory(entries, 2, 'https://b.example/')).toEqual({
      entries: [entries[0], entries[2], entries[3]],
      index: 1,
    });
    // An error page shown: the page before it.
    expect(closedHistory(entries, 1, 'https://x.example/')?.index).toBe(0);
  });

  it('falls back to the address alone, or nothing for no web page', () => {
    expect(closedHistory([], 0, 'https://a.example/x')).toEqual({
      entries: [{ url: 'https://a.example/x', title: '' }],
      index: 0,
    });
    expect(closedHistory([], 0, '')).toBeUndefined();
    expect(closedHistory([], 0, 'file:///etc/passwd')).toBeUndefined();
  });

  it('caps the entries around the one shown, and big page state and titles', () => {
    const entries = Array.from({ length: 200 }, (_, at) => ({
      url: `https://example.com/${at}`,
      title: 'T'.repeat(at === 150 ? 2000 : 1),
      pageState: at === 150 ? 'x'.repeat(MAX_PAGE_STATE_LENGTH + 1) : 's',
    }));
    const kept = closedHistory(entries, 150, '')!;
    expect(kept.entries).toHaveLength(MAX_CLOSED_ENTRIES);
    const shown = kept.entries[kept.index]!;
    expect(shown.url).toBe('https://example.com/150');
    expect(shown.pageState).toBeUndefined();
    expect(shown.title).toHaveLength(500);
    expect(kept.entries[kept.index + 1]?.pageState).toBe('s');
    // Near the end, the window keeps the last entries.
    const end = closedHistory(entries, 199, '')!;
    expect(end.entries.at(-1)?.url).toBe('https://example.com/199');
    expect(end.entries[end.index]?.url).toBe('https://example.com/199');
  });

  it('keeps page state within a budget per tab, nearest the shown entry first', () => {
    const big = 'x'.repeat(MAX_PAGE_STATE_LENGTH);
    const entries = Array.from({ length: 10 }, (_, at) => ({
      url: `https://example.com/${at}`,
      title: '',
      pageState: big,
    }));
    const kept = closedHistory(entries, 5, '')!;
    const withState = kept.entries.flatMap((entry, at) =>
      entry.pageState ? [at] : [],
    );
    expect(withState).toHaveLength(MAX_TAB_STATE_LENGTH / big.length);
    expect(withState).toContain(5);
    expect(withState).toContain(4);
    expect(withState).toContain(6);
    expect(withState).not.toContain(0);
  });

  it('leaves out addresses too long to keep', () => {
    const long = `https://example.com/?q=${'a'.repeat(MAX_ENTRY_URL_LENGTH)}`;
    const entries = [
      { url: 'https://a.example/', title: 'A' },
      { url: long, title: 'Long' },
    ];
    expect(closedHistory(entries, 1, long)).toEqual({
      entries: [entries[0]],
      index: 0,
    });
    expect(closedHistory([], 0, long)).toBeUndefined();
  });
});
