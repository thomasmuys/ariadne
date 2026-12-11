import { FORMAT_MARKS, LINK_KEY } from '@ariadne/editor';

/**
 * The control the arrow keys, Home or End move to along a toolbar, from
 * the focused one; undefined for any other key.
 */
export function nextControl<T>(
  controls: readonly T[],
  focused: unknown,
  key: string,
): T | undefined {
  if (controls.length === 0) return undefined;
  const at = controls.findIndex((control) => control === focused);
  switch (key) {
    case 'ArrowRight':
      return controls[(at + 1) % controls.length];
    case 'ArrowLeft':
      return controls[(at - 1 + controls.length) % controls.length];
    case 'Home':
      return controls[0];
    case 'End':
      return controls.at(-1);
    default:
      return undefined;
  }
}

/**
 * Whether `event` presses `key`, named as ProseMirror does (`Mod-Shift-k`,
 * where Mod is Cmd on macOS and Ctrl elsewhere). Letters match by their
 * place on the keyboard too, since Shift or Option change what they type.
 */
export function matchesKey(
  event: Pick<
    KeyboardEvent,
    'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >,
  key: string,
  mac: boolean,
): boolean {
  const parts = key.split('-');
  const name = parts.at(-1) ?? '';
  const has = (modifier: string) => parts.includes(modifier);
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  if (mod !== has('Mod') || other) return false;
  if (event.altKey !== has('Alt') || event.shiftKey !== has('Shift'))
    return false;
  return (
    event.key.toLowerCase() === name.toLowerCase() ||
    (name.length === 1 && event.code === `Key${name.toUpperCase()}`)
  );
}

/** The row's controls the keys move along: shown and enabled. */
export function rowControls(row: HTMLElement): HTMLButtonElement[] {
  // A picker is a `button` in the app, but not to happy-dom in tests.
  return [...row.querySelectorAll<HTMLButtonElement>('button, .picker')].filter(
    (control) => !control.closest('[hidden]') && !control.disabled,
  );
}

export interface ToolbarKeysOptions {
  /** Whether the row of buttons shows (not the link field). */
  inRow(): boolean;
  /** Goes back to the text, as Escape does. */
  leave(): void;
}

/**
 * The toolbar's keys: the arrows, Home and End move along the row, and
 * Escape goes back to the text. A key a control used already (a picker's
 * open menu) is left to it.
 */
export function listenToolbarKeys(
  bar: HTMLElement,
  row: HTMLElement,
  { inRow, leave }: ToolbarKeysOptions,
): void {
  bar.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      leave();
      return;
    }
    if (!inRow()) return;
    const next = nextControl(
      rowControls(row),
      document.activeElement,
      event.key,
    );
    if (next) {
      event.preventDefault();
      next.focus();
    }
  });
}

/** The key that opens Ask AI over selected text. */
export const ASK_AI_KEY = 'Mod-Shift-j';

/**
 * What a key pressed in the editor asks of the bar: Alt+F10 moves into it,
 * the link key opens the link field, the Ask AI key opens Ask AI, and a
 * mark's key is worth noting for tips (the editor applies the mark itself).
 */
export function editorKeyAction(
  event: Parameters<typeof matchesKey>[0],
  mac: boolean,
): 'toolbar' | 'link' | 'ask' | 'format' | undefined {
  if (matchesKey(event, 'Alt-F10', mac)) return 'toolbar';
  if (matchesKey(event, LINK_KEY, mac)) return 'link';
  if (matchesKey(event, ASK_AI_KEY, mac)) return 'ask';
  return FORMAT_MARKS.some(({ key }) => matchesKey(event, key, mac))
    ? 'format'
    : undefined;
}
