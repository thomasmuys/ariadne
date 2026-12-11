import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import type { AriadneBridge } from '../../ipc.ts';
import type { CommandRegistry } from '../commands/registry.ts';
import { button, el } from '../dom.ts';
import { dialogOpen, modalDialog, setOthersInert } from '../modal.ts';
import {
  captureEntry,
  keyCaps,
  shortcutGroups,
  type ShortcutEntry,
  type ShortcutGroup,
} from './shortcut-list.ts';
import { latestAnswer } from '../latest-answer.ts';

export interface ShortcutSheetOptions {
  commands: CommandRegistry;
  api: Pick<AriadneBridge, 'getCaptureShortcut' | 'onCaptureShortcut'>;
  mac: boolean;
  /** Shows where the quick capture hotkey is changed (Settings). */
  changeCapture(): void;
}

export interface ShortcutSheet {
  /** The backdrop and dialog, to add to the window. */
  readonly element: HTMLElement;
  readonly open: boolean;
  /** Opens it; closing puts the keyboard back on `from`, else where it was. */
  show(from?: HTMLElement): void;
  /** Closes it; `returnFocus` puts the keyboard back where it was. */
  hide(returnFocus?: boolean): void;
}

const TITLE_ID = 'shortcut-sheet-title';

/**
 * The keyboard shortcut sheet: every shortcut by area, from Ctrl+/ (Cmd+/)
 * or Settings. A modal dialog that closes on Escape, Done, a click beside
 * it, and Ctrl+/ again.
 */
export function createShortcutSheet({
  commands,
  api,
  mac,
  changeCapture,
}: ShortcutSheetOptions): ShortcutSheet {
  const title = el('h2', {
    className: 'dialog-title',
    id: TITLE_ID,
    textContent: 'Keyboard shortcuts',
    tabIndex: -1,
  });
  const groups = el('div', { className: 'shortcut-groups' });
  const element = modalDialog(
    TITLE_ID,
    title,
    groups,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Done', () => hide()),
    ),
  );
  element.querySelector('.dialog')?.classList.add('shortcut-sheet');
  let capture: CaptureShortcutState | undefined;
  /** Every state main pushes drops the answer on its way, which is older. */
  const pushes = latestAnswer();
  let opener: HTMLElement | undefined;

  function draw(): void {
    const list = shortcutGroups({ commands: commands.all(), mac, capture });
    const change = () => {
      hide(false);
      changeCapture();
    };
    groups.replaceChildren(
      ...list.map((group) => section(group, { mac, change })),
    );
  }

  function show(from?: HTMLElement): void {
    if (!element.hidden) return;
    const focused = document.activeElement;
    opener = from ?? (focused instanceof HTMLElement ? focused : undefined);
    draw();
    element.hidden = false;
    setOthersInert(element, true);
    title.focus();
    const asked = pushes.last();
    api
      .getCaptureShortcut()
      .then((state) => {
        if (!asked.stale()) setCapture(state);
      })
      .catch(() => {
        // Without main's answer the line says nothing about the hotkey.
      });
  }

  function hide(returnFocus = true): void {
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    // A palette field that hid itself when the sheet took focus can't have
    // it back; the window keeps it then.
    if (returnFocus && opener && shown(opener)) {
      opener.focus();
    }
    opener = undefined;
  }

  /**
   * Keeps the hotkey and redraws its keys and words only, when they changed,
   * so the Change button under the pointer or focus stays.
   */
  function setCapture(state: CaptureShortcutState): void {
    if (JSON.stringify(state) === JSON.stringify(capture)) return;
    capture = state;
    const row = groups.querySelector('[data-change="capture"]');
    if (!row) return;
    const entry = captureEntry(capture);
    row.querySelector('dt')!.textContent = entry.what;
    row
      .querySelector('.capture-keys')!
      .replaceChildren(...combinations(entry, mac));
  }
  api.onCaptureShortcut((state) => {
    pushes.drop();
    setCapture(state);
  });

  element.addEventListener('click', (event) => {
    if (event.target === element) hide();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    hide();
  });

  commands.add({
    id: 'shortcuts.show',
    title: 'Show keyboard shortcuts',
    keywords: ['keys', 'hotkeys', 'help', 'cheat sheet'],
    key: '/',
    // Over another dialog, closing this one would wake the window behind both.
    enabled: () => !dialogOpen(element),
    run: () => {
      if (element.hidden) show();
      else hide();
    },
  });

  return {
    element,
    get open() {
      return !element.hidden;
    },
    show,
    hide,
  };
}

/** How a group is drawn: the platform's key names, and the Change action. */
interface DrawOptions {
  mac: boolean;
  change(): void;
}

/** One area's shortcuts: its heading and a row per shortcut. */
function section(group: ShortcutGroup, options: DrawOptions): HTMLElement {
  const id = `shortcuts-${group.title.toLowerCase().replaceAll(/\W+/g, '-')}`;
  const rows = group.entries.map((entry) => {
    const row = el(
      'div',
      { className: 'shortcut-row' },
      el('dt', { textContent: entry.what }),
      el('dd', {}, ...keysOf(entry, options)),
    );
    if (entry.change) row.dataset.change = entry.change;
    return row;
  });
  const box = el(
    'section',
    { className: 'shortcut-group' },
    el('h3', { id, textContent: group.title }),
    el('dl', {}, ...rows),
  );
  box.setAttribute('aria-labelledby', id);
  return box;
}

/** What to press for `entry`, and Change for a hotkey the user sets. */
function keysOf(
  entry: ShortcutEntry,
  { mac, change: onChange }: DrawOptions,
): (Node | string)[] {
  if (entry.change !== 'capture') return combinations(entry, mac);
  const change = button('Change', onChange);
  change.className = 'quiet small';
  change.setAttribute('aria-label', 'Change the quick capture shortcut');
  // Off or taken, the line says so in words, and only Change shows here.
  const keys = el('span', { className: 'capture-keys' });
  keys.append(...combinations(entry, mac));
  return [keys, change];
}

/** Each combination of `entry`, with "or" between them. */
function combinations(entry: ShortcutEntry, mac: boolean): (Node | string)[] {
  return entry.keys.flatMap((keys, at) => [
    ...(at > 0 ? [' or '] : []),
    combination(keys, entry.typed ?? false, mac),
  ]);
}

/** One combination as key caps, or text to type in one cap. */
function combination(keys: string, typed: boolean, mac: boolean): HTMLElement {
  const caps = typed ? [keys] : keyCaps(keys, mac);
  const box = el(
    'span',
    { className: 'shortcut-keys' },
    ...caps.map((cap) => el('kbd', { textContent: cap })),
  );
  if (typed) box.dataset.typed = 'true';
  return box;
}

/** Whether `element` is on screen to take focus back. */
function shown(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.closest('[hidden]') &&
    element.checkVisibility()
  );
}
