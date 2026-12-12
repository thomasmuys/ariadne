import type { AppMenuEntry } from './channels.ts';

/** The parts of Electron's `MenuItem` a window's copy of the menu needs. */
export interface MenuItemLike {
  id: string;
  label: string;
  type: string;
  enabled: boolean;
  visible: boolean;
  accelerator?: string | null;
  submenu?: { items: readonly MenuItemLike[] } | null;
}

/**
 * The menu as a window draws it: hidden items left out, separators only
 * between items, labels without their `&` access keys and keys in words.
 */
export function describeMenu(
  items: readonly MenuItemLike[],
  mac: boolean,
): AppMenuEntry[] {
  const entries: AppMenuEntry[] = [];
  for (const item of items) {
    if (!item.visible) continue;
    if (item.type === 'separator') {
      if (entries.length > 0 && entries.at(-1)?.kind !== 'separator') {
        entries.push({ kind: 'separator' });
      }
      continue;
    }
    const label = plainLabel(item.label);
    if (item.submenu) {
      const inner = describeMenu(item.submenu.items, mac);
      if (inner.length > 0) {
        entries.push({ kind: 'submenu', id: item.id, label, items: inner });
      }
      continue;
    }
    const keys = item.accelerator
      ? acceleratorLabel(item.accelerator, mac)
      : undefined;
    entries.push({
      kind: 'item',
      id: item.id,
      label,
      ...(keys ? { keys } : {}),
      enabled: item.enabled,
    });
  }
  if (entries.at(-1)?.kind === 'separator') entries.pop();
  return entries;
}

/** A label without Windows' `&` access-key marks (`&&` is a plain `&`). */
export function plainLabel(label: string): string {
  return label.replace(/&(&?)/g, '$1');
}

const OTHER_NAMES: Record<string, string> = {
  cmdorctrl: 'Ctrl',
  commandorcontrol: 'Ctrl',
  control: 'Ctrl',
  ctrl: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Win',
  meta: 'Win',
  plus: '+',
};

const MAC_NAMES: Record<string, string> = {
  cmdorctrl: '⌘',
  commandorcontrol: '⌘',
  cmd: '⌘',
  command: '⌘',
  control: '⌃',
  ctrl: '⌃',
  alt: '⌥',
  option: '⌥',
  shift: '⇧',
  plus: '+',
};

/**
 * An Electron accelerator in the words the app shows keys with:
 * `Shift+CmdOrCtrl+N` is `Ctrl Shift N`, or `⇧⌘N` on macOS: modifiers
 * first in the system's order, spaced apart except on macOS.
 */
export function acceleratorLabel(accelerator: string, mac: boolean): string {
  // A `+` key is written `Plus`, so `+` only ever separates.
  const parts = accelerator.split('+').filter((part) => part !== '');
  const names = mac ? MAC_NAMES : OTHER_NAMES;
  const words = parts.map((part) => {
    const named = names[part.toLowerCase()];
    if (named) return named;
    return part.length === 1 ? part.toUpperCase() : part;
  });
  const order = mac ? ['⌃', '⌥', '⇧', '⌘'] : ['Ctrl', 'Alt', 'Shift', 'Win'];
  const modifiers = words
    .filter((word) => order.includes(word))
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const keys = words.filter((word) => !order.includes(word));
  return [...modifiers, ...keys].join(mac ? '' : ' ');
}
