import { onAction } from './actions.ts';
import { markShown, recordAction, tipToShow } from './coach.ts';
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
  /** Whether a tip may not show now (a dialog is open, a web page is on top). */
  blocked(): boolean;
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
  /** The tip on the card, to thank the user when they follow it. */
  let shown: Tip | undefined;

  function offer(): void {
    timer = undefined;
    if (card.showing || options.blocked()) return;
    const tip = tipToShow(store.read(), tips, now());
    if (!tip) return;
    store.update((state) => markShown(state, tip, now()));
    shown = tip;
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
    if (shown && card.showing && learned.includes(shown)) card.learned();
    // A tip waits for a quiet moment, so it never lands under a click.
    clearTimeout(timer);
    timer = setTimeout(offer, delayMs);
    options.onChange();
  });
  // Another window changed what tips know: the user may have followed the
  // tip on this card there.
  const fromOtherWindow = (event: StorageEvent) => {
    if (event.key !== TIPS_KEY) return;
    if (shown && card.showing && store.read().learned.includes(shown.id)) {
      card.learned();
    }
    options.onChange();
  };
  window.addEventListener('storage', fromOtherWindow);
  return () => {
    stop();
    window.removeEventListener('storage', fromOtherWindow);
    clearTimeout(timer);
  };
}
