// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { didAction } from './actions.ts';
import type { Tip } from './registry.ts';
import { createTipCard } from './tip-card.ts';
import { startTipCoach } from './tip-coach.ts';
import { createTipStore } from './tip-store.ts';

const TIPS: Tip[] = [
  {
    id: 'search-key',
    when: { action: 'page-opened-from-tree', count: 2 },
    learnedBy: 'key:search',
    text: 'Press {key:k} to search.',
    guide: { page: 'use/search', anchor: 'keys' },
    where: 'anywhere',
  },
  {
    id: 'slash-menu',
    when: { action: 'page-created', count: 1 },
    learnedBy: 'slash-menu-used',
    text: 'Type / in a page.',
    guide: { page: 'use/pages' },
    where: ['page'],
  },
];

function storage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

describe('tips as the user works', () => {
  let stop = () => {};
  let now = 0;
  const blocked = { value: false };
  const place = { view: 'page', placed: true };
  let placeChanged = () => {};
  /** Moves the user to `view` (or hides the sidebar) as the window would. */
  const go = (view: string, placed = true) => {
    place.view = view;
    place.placed = placed;
    placeChanged();
  };
  const learnMore = vi.fn();
  const onChange = vi.fn();
  let card = createTipCard();
  let store = createTipStore(storage());

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    blocked.value = false;
    place.view = 'page';
    place.placed = true;
    card = createTipCard();
    store = createTipStore(storage());
    document.body.replaceChildren(card.element);
    stop = startTipCoach({
      store,
      tips: TIPS,
      card,
      key: (letter) => `Ctrl+${letter.toUpperCase()}`,
      learnMore,
      blocked: () => blocked.value,
      view: () => place.view,
      placed: () => place.placed,
      onPlaceChange: (listener) => {
        placeChanged = listener;
        return () => (placeChanged = () => {});
      },
      onChange,
      now: () => now,
      delayMs: 100,
    });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  const text = () => card.element.querySelector('.tip-text')?.textContent;

  it('shows a tip a moment after the action that makes it useful, once', () => {
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(200);
    expect(card.showing).toBe(false);
    didAction('page-opened-from-tree');
    expect(card.showing).toBe(false);
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(true);
    // The words go in once the card shows, so screen readers hear them.
    expect(text()).toBe('');
    vi.advanceTimersByTime(100);
    expect(text()).toBe('Press Ctrl+K to search.');
    card.element
      .querySelector<HTMLButtonElement>('.tip-actions button:last-child')!
      .click();
    expect(card.element.hidden).toBe(true);
    now += 10 * 24 * 60 * 60 * 1000;
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
  });

  it('thanks the user and goes when they do what it says', () => {
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    didAction('key:search');
    expect(text()).toContain("won't show again");
    vi.advanceTimersByTime(3000);
    expect(card.element.hidden).toBe(true);
    expect(store.read().learned).toEqual(['search-key']);
  });

  it('waits for a quiet moment, and closes on Escape', () => {
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(90);
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(90);
    expect(card.showing).toBe(false);
    vi.advanceTimersByTime(10);
    expect(card.showing).toBe(true);
    card.element
      .querySelector('button')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(card.showing).toBe(false);
  });

  it('thanks the user when they follow the tip in another window', () => {
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    store.update((state) => ({ ...state, learned: ['search-key'] }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'ariadne:tips' }));
    vi.advanceTimersByTime(100);
    expect(text()).toContain("won't show again");
  });

  it('opens Help where the tip says more', () => {
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    card.element
      .querySelector<HTMLButtonElement>('.tip-actions button')!
      .click();
    expect(learnMore).toHaveBeenCalledWith(TIPS[0]);
    expect(card.showing).toBe(false);
  });

  it('waits while a dialog or web page is in front', () => {
    blocked.value = true;
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
    blocked.value = false;
    didAction('row:today');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(true);
  });

  it('never shows a tip already learned, and nothing when tips are off', () => {
    didAction('key:search');
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
    store.update((state) => ({ ...state, learned: [], frequency: 'off' }));
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
  });

  it('shows a tip only in the view it is about, and waits for it', () => {
    go('tasks');
    didAction('page-created');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
    go('page');
    vi.advanceTimersByTime(200);
    expect(text()).toBe('Type / in a page.');
  });

  it('puts a tip away unread when the user leaves its view', () => {
    didAction('page-created');
    vi.advanceTimersByTime(200);
    expect(card.showing).toBe(true);
    go('tasks');
    expect(card.showing).toBe(false);
    expect(card.element.hidden).toBe(true);
    // Not counted as seen: it comes back on the next page, the same day.
    expect(store.read().seen).toEqual([]);
    expect(store.read().lastShown).toBeUndefined();
    go('page');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(true);
    // Got it counts it as seen, and a view change then keeps it away.
    card.element
      .querySelector<HTMLButtonElement>('.tip-actions button:last-child')!
      .click();
    go('tasks');
    go('page');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
    expect(store.read().seen).toEqual(['slash-menu']);
  });

  it('keeps a tip that works anywhere, but puts any away with the sidebar', () => {
    didAction('page-opened-from-tree');
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    go('tasks');
    expect(card.showing).toBe(true);
    go('tasks', false);
    expect(card.showing).toBe(false);
    didAction('page-opened-from-tree');
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(false);
    go('tasks', true);
    vi.advanceTimersByTime(100);
    expect(card.showing).toBe(true);
  });

  it('keeps thanking the user across a view change', () => {
    didAction('page-created');
    vi.advanceTimersByTime(200);
    didAction('slash-menu-used');
    go('tasks');
    expect(text()).toContain("won't show again");
    expect(store.read().learned).toEqual(['slash-menu']);
  });
});
