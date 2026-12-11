import { describe, expect, it } from 'vitest';
import type { BrowserTab } from './browser-state.ts';
import { pageSeen } from './visits.ts';

const TAB: BrowserTab = {
  id: 't1',
  url: 'https://example.com/a',
  title: 'Example',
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

describe('pageSeen', () => {
  it("records the user's own pages with their profile and title", () => {
    expect(pageSeen(TAB, true)).toEqual({
      profile: 'personal',
      url: 'https://example.com/a',
      title: 'Example',
      navigated: true,
    });
    expect(pageSeen({ ...TAB, profile: 'p-work' }, false)).toMatchObject({
      profile: 'p-work',
      navigated: false,
    });
  });

  it("leaves out agents' tabs, even in the user's profile", () => {
    expect(pageSeen({ ...TAB, byAgent: true }, true)).toBeUndefined();
    expect(pageSeen({ ...TAB, profile: 'agent' }, true)).toBeUndefined();
  });

  it('leaves out new tabs, failed loads and anything but web pages', () => {
    expect(pageSeen({ ...TAB, url: '' }, true)).toBeUndefined();
    expect(pageSeen({ ...TAB, error: 'Not found' }, true)).toBeUndefined();
    expect(pageSeen({ ...TAB, url: 'about:blank' }, true)).toBeUndefined();
    expect(pageSeen({ ...TAB, url: 'data:text/html,x' }, true)).toBeUndefined();
    const long = `https://example.com/?q=${'x'.repeat(2100)}`;
    expect(pageSeen({ ...TAB, url: long }, true)).toBeUndefined();
  });
});
