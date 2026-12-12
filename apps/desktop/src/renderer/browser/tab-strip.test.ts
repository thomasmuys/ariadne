// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserState,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { dropPlace } from './tab-drag.ts';
import { pinnedMark } from './tab-display.ts';
import { createTabStrip } from './tab-strip.ts';

const tab = (id: string, change: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  url: `https://www.${id}.example/`,
  title: `Title ${id}`,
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

let version = 0;
const state = (tabs: BrowserTab[]): BrowserState => ({
  version: ++version,
  tabs,
  activeId: tabs[0]?.id,
});

function setUp() {
  const root = document.createElement('div');
  document.body.append(root);
  const options = {
    root,
    panelId: 'page',
    select: vi.fn(),
    pick: vi.fn(),
    close: vi.fn(),
    move: vi.fn(),
    menu: vi.fn(),
    mute: vi.fn(),
  };
  const strip = createTabStrip(options);
  const render = (tabs: BrowserTab[], selected: string[] = []) =>
    strip.render({ ...state(tabs), selected }, () => undefined);
  const item = (id: string) =>
    root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  return { root, options, render, item };
}

afterEach(() => document.body.replaceChildren());

describe('dropPlace', () => {
  const tabs = [
    { id: 'p', pinned: true },
    { id: 'a', pinned: false },
    { id: 'b', pinned: false },
    { id: 'c', pinned: false },
  ];
  it('places a tab before or after the one it is dropped on', () => {
    expect(dropPlace(tabs, 'a', 'c', true)).toBe(3);
    expect(dropPlace(tabs, 'a', 'c', false)).toBe(2);
    expect(dropPlace(tabs, 'c', 'a', false)).toBe(1);
    expect(dropPlace(tabs, 'c', 'a', true)).toBe(2);
  });
  it('refuses a drop that moves nothing or crosses the pinned tabs', () => {
    expect(dropPlace(tabs, 'a', 'b', false)).toBeUndefined();
    expect(dropPlace(tabs, 'a', 'a', true)).toBeUndefined();
    expect(dropPlace(tabs, 'a', 'p', false)).toBeUndefined();
    expect(dropPlace(tabs, 'p', 'a', true)).toBeUndefined();
    expect(dropPlace(tabs, 'x', 'a', true)).toBeUndefined();
  });
});

describe('pinnedMark', () => {
  it("shows the site's first letter, without www", () => {
    expect(pinnedMark(tab('mail'))).toBe('M');
    expect(pinnedMark(tab('n', { url: '', title: '' }))).toBe('N');
  });
});

describe('createTabStrip', () => {
  it('draws a pinned tab small, named in full, with no close button', () => {
    const t = setUp();
    t.render([tab('mail', { pinned: true }), tab('news')]);
    const pinned = t.item('mail');
    expect(pinned.classList.contains('pinned')).toBe(true);
    const button = pinned.querySelector('[role=tab]')!;
    expect(button.textContent).toBe('M');
    expect(button.getAttribute('aria-label')).toBe('Title mail, pinned');
    expect(pinned.querySelector<HTMLElement>('.icon')!.hidden).toBe(true);
    // A middle click leaves it open; other tabs close.
    button.dispatchEvent(new MouseEvent('auxclick', { button: 1 }));
    expect(t.options.close).not.toHaveBeenCalled();
    t.item('news')
      .querySelector('[role=tab]')!
      .dispatchEvent(new MouseEvent('auxclick', { button: 1 }));
    expect(t.options.close).toHaveBeenCalledWith('news');
    t.render([tab('mail'), tab('news')]);
    expect(button.textContent).toBe('Title mail');
    expect(button.hasAttribute('aria-label')).toBe(false);
  });

  it('says a tab sleeps, until it wakes', () => {
    const t = setUp();
    t.render([tab('mail'), tab('news', { asleep: true })]);
    const news = t.item('news');
    const button = news.querySelector<HTMLElement>('[role=tab]')!;
    expect(news.classList.contains('asleep')).toBe(true);
    expect(button.getAttribute('aria-description')).toBe(
      'Asleep to save memory: loads again when shown',
    );
    expect(button.title).toContain('Asleep');
    t.render([tab('mail'), tab('news')]);
    expect(news.classList.contains('asleep')).toBe(false);
    expect(button.hasAttribute('aria-description')).toBe(false);
    expect(button.title).not.toContain('Asleep');
  });

  it('keeps the keyboard on a tab that moves', () => {
    const t = setUp();
    t.render([tab('a'), tab('b')]);
    const button = t.item('b').querySelector<HTMLElement>('[role=tab]')!;
    button.focus();
    t.render([tab('b'), tab('a')]);
    expect(t.root.firstElementChild).toBe(t.item('b'));
    expect(document.activeElement).toBe(button);
  });

  it('opens the menu by right-click at the pointer, by key under the tab', () => {
    const t = setUp();
    t.render([tab('a')]);
    const button = t.item('a').querySelector('[role=tab]')!;
    button.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, detail: 1 }),
    );
    expect(t.options.menu).toHaveBeenLastCalledWith('a');
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F10', shiftKey: true }),
    );
    expect(t.options.menu).toHaveBeenLastCalledWith('a', { x: 0, y: 0 });
  });

  it('selects by click or key and opens the menu on the focused tab', () => {
    const t = setUp();
    t.render([tab('a'), tab('b'), tab('c')]);
    const button = (id: string) =>
      t.item(id).querySelector<HTMLButtonElement>('[role=tab]')!;
    const b = button('b');
    b.dispatchEvent(new MouseEvent('click', { ctrlKey: true }));
    expect(t.options.pick).toHaveBeenLastCalledWith('b', false);
    b.dispatchEvent(new MouseEvent('click', { shiftKey: true }));
    expect(t.options.pick).toHaveBeenLastCalledWith('b', true);
    b.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }),
    );
    expect(t.options.pick).toHaveBeenLastCalledWith('c', true);
    expect(document.activeElement).toBe(button('c'));
    button('c').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F10', shiftKey: true }),
    );
    expect(t.options.menu).toHaveBeenCalledWith('c', { x: 0, y: 0 });
    button('c').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', ctrlKey: true }),
    );
    expect(document.activeElement).toBe(b);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', ctrlKey: true }));
    expect(t.options.pick).toHaveBeenLastCalledWith('b', false);
    expect(t.options.select).not.toHaveBeenCalled();
  });

  it('marks selected tabs separately from the page that is showing', () => {
    const t = setUp();
    t.render(
      [tab('a'), tab('b', { siteMuted: true, muted: true }), tab('c')],
      ['a', 'b'],
    );
    expect(t.root.getAttribute('aria-multiselectable')).toBe('true');
    const tabs = [...t.root.querySelectorAll('[role=tab]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'true',
      'false',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('aria-current'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs[1]!.getAttribute('aria-description')).toBe('Muted');
    const speaker = t
      .item('b')
      .querySelector<HTMLButtonElement>('.browser-tab-sound')!;
    expect(speaker.hidden).toBe(false);
    speaker.focus();
    t.render([tab('a'), tab('b'), tab('c')]);
    expect(document.activeElement).toBe(tabs[1]);
  });

  it('moves a dropped tab and holds redraws while one is dragged', () => {
    const t = setUp();
    t.render([tab('a'), tab('b'), tab('c')]);
    const drag = (type: string, id: string, clientX = 0) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
      }) as DragEvent;
      Object.defineProperty(event, 'dataTransfer', {
        value: { setData: vi.fn(), effectAllowed: '' },
      });
      t.item(id).dispatchEvent(event);
      return event;
    };
    drag('dragstart', 'a');
    t.render([tab('a'), tab('b')]);
    // Held: the row under the pointer stays as it was.
    expect(t.item('c')).not.toBeNull();
    expect(drag('dragover', 'c', 1).defaultPrevented).toBe(true);
    expect(t.item('c').dataset.drop).toBe('after');
    drag('drop', 'c', 1);
    expect(t.options.move).toHaveBeenCalledWith('a', 'c', true);
    // The held redraw runs once the drag ends.
    expect(t.item('c')).toBeNull();
    expect(t.root.querySelector('[data-drop]')).toBeNull();
  });
});

describe('tab sound', () => {
  const sound = (item: HTMLElement) =>
    item.querySelector<HTMLButtonElement>('.browser-tab-sound')!;

  it('shows a speaker only while the tab plays sound or is muted', () => {
    const t = setUp();
    t.render([tab('a'), tab('b', { audible: true })]);
    expect(sound(t.item('a')).hidden).toBe(true);
    const speaker = sound(t.item('b'));
    expect(speaker.hidden).toBe(false);
    expect(speaker.getAttribute('aria-label')).toBe('Mute tab, Title b');
    expect(speaker.tabIndex).toBe(-1);
    expect(
      t.item('b').querySelector('[role=tab]')!.getAttribute('title'),
    ).toContain('Playing sound');

    speaker.click();
    expect(t.options.mute).toHaveBeenCalledWith('b', true);

    t.render([tab('a'), tab('b', { muted: true })]);
    expect(sound(t.item('b'))).toBe(speaker);
    expect(speaker.getAttribute('aria-label')).toBe('Unmute tab, Title b');
    expect(
      speaker.querySelector('[data-icon]')!.getAttribute('data-icon'),
    ).toBe('muted');
    expect(
      t.item('b').querySelector('[role=tab]')!.getAttribute('aria-description'),
    ).toBe('Muted');
    speaker.click();
    expect(t.options.mute).toHaveBeenLastCalledWith('b', false);
  });

  it('keeps a pinned tab’s speaker beside its letter', () => {
    const t = setUp();
    t.render([tab('a', { pinned: true, audible: true })]);
    expect(t.item('a').classList.contains('sounding')).toBe(true);
    expect(sound(t.item('a')).hidden).toBe(false);
    t.render([tab('a', { pinned: true })]);
    expect(t.item('a').classList.contains('sounding')).toBe(false);
  });
});
