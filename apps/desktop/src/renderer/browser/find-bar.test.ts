// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { createFindBar, matchText } from './find-bar.ts';

const tab = (id: string, change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: 'https://a.com/',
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

function setUp(initial: BrowserTab = tab('tab-1')) {
  const root = document.createElement('div');
  root.hidden = true;
  document.body.append(root);
  const sent: BrowserAction[] = [];
  let active: BrowserTab | undefined = initial;
  const bar = createFindBar({
    root,
    act: (action) => sent.push(action),
    active: () => active,
  });
  const field = root.querySelector('input')!;
  const type = (text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('input'));
  };
  const press = (key: string, shiftKey = false) =>
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, cancelable: true }),
    );
  const named = (name: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  return {
    root,
    bar,
    sent,
    field,
    type,
    press,
    named,
    count: () => root.querySelector('[role="status"]')!.textContent,
    setActive: (next: BrowserTab | undefined) => (active = next),
  };
}

afterEach(() => document.body.replaceChildren());

describe('matchText', () => {
  it('says which match of how many, or none', () => {
    expect(matchText(undefined)).toBe('');
    expect(matchText({ text: 'a', active: 0, matches: 0 })).toBe('No matches');
    expect(matchText({ text: 'a', active: 2, matches: 5 })).toBe('2 of 5');
  });
});

describe('find bar', () => {
  it('opens on a page only, with the cursor in the field', () => {
    const t = setUp(tab('tab-1', { url: '' }));
    t.bar.show();
    expect(t.bar.open).toBe(false);
    t.setActive(tab('tab-1'));
    t.bar.show();
    expect(t.bar.open).toBe(true);
    expect(document.activeElement).toBe(t.field);
  });

  it('finds as you type, steps with Enter and Shift+Enter, and shows the count', () => {
    const t = setUp();
    t.bar.show();
    t.type('wor');
    t.type('word');
    expect(t.sent).toEqual([
      { type: 'find', id: 'tab-1', text: 'wor', forward: true, again: false },
      { type: 'find', id: 'tab-1', text: 'word', forward: true, again: false },
    ]);
    // Matches for the older text never show.
    t.bar.render(
      tab('tab-1', { found: { text: 'wor', active: 1, matches: 9 } }),
    );
    expect(t.count()).toBe('');
    expect(t.named('Next match').disabled).toBe(true);
    t.bar.render(
      tab('tab-1', { found: { text: 'word', active: 1, matches: 3 } }),
    );
    expect(t.count()).toBe('1 of 3');
    expect(t.named('Next match').disabled).toBe(false);
    t.sent.length = 0;
    t.press('Enter');
    t.press('Enter', true);
    t.named('Previous match').click();
    expect(
      t.sent.map((a) => a.type === 'find' && [a.forward, a.again]),
    ).toEqual([
      [true, true],
      [false, true],
      [false, true],
    ]);
  });

  it('stops the find when the field is emptied', () => {
    const t = setUp();
    t.bar.show();
    t.type('a');
    t.type('');
    expect(t.sent.at(-1)).toEqual({
      type: 'stop-find',
      id: 'tab-1',
      focusPage: false,
    });
  });

  it('closes with Escape and gives the page back the keyboard', () => {
    const t = setUp();
    t.bar.show();
    t.type('a');
    t.press('Escape');
    expect(t.bar.open).toBe(false);
    expect(t.sent.at(-1)).toEqual({
      type: 'stop-find',
      id: 'tab-1',
      focusPage: true,
    });
    // Opening again finds the same text again.
    t.sent.length = 0;
    t.bar.show();
    expect(t.field.value).toBe('a');
    expect(t.sent).toEqual([
      { type: 'find', id: 'tab-1', text: 'a', forward: true, again: false },
    ]);
  });

  it('closes when another tab shows, leaving the keyboard where it is', () => {
    const t = setUp();
    t.bar.show();
    t.type('a');
    t.bar.render(tab('tab-2'));
    expect(t.bar.open).toBe(false);
    expect(t.sent.at(-1)).toEqual({
      type: 'stop-find',
      id: 'tab-1',
      focusPage: false,
    });
  });
});
