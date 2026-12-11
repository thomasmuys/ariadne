import { currentView } from '../diagnostics/slow-window.ts';
import { button, el } from '../dom.ts';
import { openHelp } from '../help/help-section.ts';
import { overlayOpen } from '../modal.ts';
import { labelled } from '../picker/choices.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { isMac } from '../shell.ts';
import {
  TIP_FREQUENCIES,
  tipStatus,
  type TipFrequency,
  type TipState,
  type TipStatus,
} from './coach.ts';
import { TIPS, tipText, type Tip } from './registry.ts';
import { createTipCard } from './tip-card.ts';
import { startTipCoach } from './tip-coach.ts';
import { createTipStore, type TipStore } from './tip-store.ts';

const FREQUENCY_LABELS: Record<TipFrequency, string> = {
  normal: 'When they help, at most one a day',
  less: 'Less often, at most one a week',
  off: 'Never',
};

const STATUS_LABELS: Record<TipStatus, string> = {
  learned: 'You use this',
  seen: 'Shown',
  new: 'Not shown yet',
};

/** Ctrl (⌘ on macOS) plus `letter`, as prose writes it: Ctrl+K, ⌘K. */
const keyName = (letter: string): string =>
  isMac() ? `⌘${letter.toUpperCase()}` : `Ctrl+${letter.toUpperCase()}`;

const learnMore = (tip: Tip) => openHelp(tip.guide.page, tip.guide.anchor);

/**
 * Settings > Tips: how often tips show, and every tip with whether it was
 * shown or the user already does what it says. Mounting it starts the
 * coach that shows them (`tip-coach.ts`).
 */
export const tipsSection: SettingsSection = {
  id: 'tips',
  label: 'Tips',
  group: 'Ariadne',
  description:
    'Ariadne shows a tip only after you do something it could make quicker. Each tip shows once, and never once you use what it suggests.',
  keywords: ['hints', 'help', 'learn'],
  mount(root) {
    const store = createTipStore();
    const card = createTipCard();
    placeCard(card.element);
    const list = el('ul', { className: 'tips-list' });
    const frequency = frequencyField(store);
    const again = button('Show tips again', () => {
      store.update((state) => {
        const next: TipState = { ...state, seen: [] };
        delete next.lastShown;
        return next;
      });
      draw();
    });
    again.id = 'tips-again';
    root.append(
      frequency.element,
      el('h3', { className: 'settings-subhead', textContent: 'All tips' }),
      list,
      again,
    );

    let visible = false;
    function draw(): void {
      const state = store.read();
      list.replaceChildren(
        ...TIPS.map((tip) => tipRow(tip, tipStatus(state, tip))),
      );
      again.disabled = state.seen.length === 0;
    }

    startTipCoach({
      store,
      tips: TIPS,
      card,
      key: keyName,
      learnMore,
      blocked: overlayOpen,
      view: () => currentView(),
      placed: () =>
        card.element.isConnected &&
        !document.body.classList.contains('sidebar-collapsed'),
      onPlaceChange: watchPlace,
      onChange: () => {
        if (visible) draw();
        // Another window may have changed it; not under a user choosing.
        if (document.activeElement !== frequency.picker) {
          frequency.picker.value = store.read().frequency;
        }
      },
    });
    return {
      show() {
        visible = true;
        draw();
      },
      hide() {
        visible = false;
      },
    };
  },
};

/**
 * The card sits at the foot of the sidebar, above notices and the host's
 * status, so it never covers a view's controls, the message box or a
 * scrollbar, at any width (docs/design.md, Tip).
 */
function placeCard(card: HTMLElement): void {
  const notice = document.getElementById('notice');
  if (notice?.parentElement) notice.before(card);
  else document.getElementById('sidebar')?.append(card);
}

/**
 * Calls `listener` when the view in the page's place changes or the
 * sidebar is hidden or shown.
 */
function watchPlace(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  const main = document.querySelector('main');
  if (main) observer.observe(main, { attributeFilter: ['data-view'] });
  observer.observe(document.body, { attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/** The Show tips picker, saved as soon as it changes. */
function frequencyField(store: TipStore): {
  element: HTMLElement;
  picker: Picker;
} {
  const picker = createPicker({
    className: 'field',
    choices: labelled(TIP_FREQUENCIES, FREQUENCY_LABELS),
    value: store.read().frequency,
  });
  picker.id = 'tips-frequency';
  picker.addEventListener('change', () => {
    const chosen = picker.value as TipFrequency;
    store.update((state) => ({ ...state, frequency: chosen }));
  });
  const label = el('label', { textContent: 'Show tips' });
  label.htmlFor = picker.id;
  return {
    element: el('div', { className: 'tips-frequency' }, label, picker),
    picker,
  };
}

function tipRow(tip: Tip, status: TipStatus): HTMLElement {
  const chip = el('span', {
    className: 'tip-status',
    textContent: STATUS_LABELS[status],
  });
  chip.dataset.status = status;
  return el(
    'li',
    { className: 'tip-row' },
    el('span', {
      className: 'tip-row-text',
      textContent: tipText(tip, keyName),
    }),
    chip,
    button('Learn more', () => learnMore(tip), { className: 'quiet small' }),
  );
}
