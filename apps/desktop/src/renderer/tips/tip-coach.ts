import { onAction } from './actions.ts';
import {
  markShown,
  recordAction,
  tipFits,
  tipToShow,
  unmarkShown,
} from './coach.ts';
import { tipText, type Tip } from './registry.ts';
import type { TipCard } from './tip-card.ts';
import { TIPS_KEY, type TipStore } from './tip-store.ts';

export interface TipCoachOptions {
  store: TipStore;
  tips: readonly Tip[];
  card: TipCard;
  /** Ctrl (⌘ on macOS) plus a key, as this computer writes it. */
  key(letter: string): string;
  /** Opens Help where a tip says more. */
  learnMore(tip: Tip): void;
  /** Whether a tip may not show now (a dialog or menu is open). */
  blocked(): boolean;
  /**
   * Where the user is: the main area's `data-view`, or `page`. A tip shows
   * only in a view it is about (`Tip.where`).
   */
  view(): string;
  /** Whether the card has its place now (the sidebar shows). */
  placed(): boolean;
  /**
   * Calls `listener` whenever the view or the card's place may have
   * changed, until the returned function is called.
   */
  onPlaceChange(listener: () => void): () => void;
  /** Runs after every change, for Settings > Tips. */
  onChange(): void;
  now?: () => number;
  /** How long after the last action the tip shows. */
  delayMs?: number;
}

/**
 * Listens to what the user does and shows a tip when one would help:
 * counts actions, marks tips learned, and puts at most one tip on the card
 * as often as the user allows.
 */
export function startTipCoach(options: TipCoachOptions): () => void {
  const { store, tips, card, now = Date.now, delayMs = 1500 } = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The tip on the card, to thank the user when they follow it, with when it
   * showed and the time of the tip before, to take it back if it goes unread.
   */
  let shown:
    | { tip: Tip; at: number; before: number | undefined; learned: boolean }
    | undefined;

  function offer(): void {
    timer = undefined;
    if (card.showing || options.blocked() || !options.placed()) return;
    const tip = tipToShow(store.read(), tips, now(), options.view());
    if (!tip) return;
    const at = now();
    const before = store.read().lastShown;
    store.update((state) => markShown(state, tip, at));
    shown = { tip, at, before, learned: false };
    card.show({
      text: tipText(tip, options.key),
      learnMore: () => {
        card.hide();
        options.learnMore(tip);
      },
    });
    options.onChange();
  }

  const stop = onAction((action) => {
    let learned: Tip[] = [];
    store.update((state) => {
      const result = recordAction(state, action, tips);
      learned = result.learned;
      return result.state;
    });
    if (shown && card.showing && learned.includes(shown.tip)) thank(shown);
    later();
    options.onChange();
  });

  /** A tip waits for a quiet moment, so it never lands under a click. */
  function later(): void {
    clearTimeout(timer);
    timer = setTimeout(offer, delayMs);
  }

  function thank(tip: NonNullable<typeof shown>): void {
    tip.learned = true;
    card.learned();
  }

  // Leaving the view a tip is about (or hiding the sidebar it sits in) puts
  // it away unread: it may show again where it applies.
  const stopPlace = options.onPlaceChange(() => {
    const leaving = shown;
    const stays =
      options.placed() && leaving && tipFits(leaving.tip, options.view());
    if (leaving && card.showing && !leaving.learned && !stays) {
      shown = undefined;
      card.hide();
      store.update((state) => unmarkShown(state, leaving.tip, leaving));
      options.onChange();
    }
    // The new view may have a tip waiting.
    if (!card.showing) later();
  });
  // Another window changed what tips know: the user may have followed the
  // tip on this card there.
  const fromOtherWindow = (event: StorageEvent) => {
    if (event.key !== TIPS_KEY) return;
    if (shown && card.showing && store.read().learned.includes(shown.tip.id)) {
      thank(shown);
    }
    options.onChange();
  };
  window.addEventListener('storage', fromOtherWindow);
  return () => {
    stop();
    stopPlace();
    window.removeEventListener('storage', fromOtherWindow);
    clearTimeout(timer);
  };
}
