import { isTextField } from '../dom.ts';
import { didAction } from '../tips/actions.ts';

/** What a key that moves around Mail does. */
export type MailMoveKey =
  'next' | 'previous' | 'open' | 'compose' | 'search' | 'back';

/** The keys that move around Mail, as the Ctrl+/ sheet lists them. */
const MOVE_KEYS: Record<string, MailMoveKey> = {
  j: 'next',
  k: 'previous',
  o: 'open',
  c: 'compose',
  '/': 'search',
  Escape: 'back',
};

/** A row of the conversation list. */
const ROW = '[data-mail-id]';

/** A reply or new mail form, whose buttons J or C would swap for another. */
const FORM = '.mail-reply, .mail-compose';

/**
 * A control that takes letters, Escape or arrows itself: a field, a
 * picker, an open menu or a dialog.
 */
function takesKeys(node: HTMLElement): boolean {
  return (
    isTextField(node) ||
    node.isContentEditable ||
    node.matches('[aria-haspopup][aria-expanded="true"]') ||
    node.closest(
      'select, .picker, [role="menu"], .menu, dialog, [role="dialog"]',
    ) !== null
  );
}

/**
 * What a key press in Mail does, or undefined. Keys typed in a field,
 * held with Ctrl, Alt, Cmd or (letters) Shift, or a key another control
 * took, are left alone. Enter counts only on a row, which it opens. In a
 * reply or new mail form only Escape counts, which goes back to the list.
 */
export function moveKeyOf(event: KeyboardEvent): MailMoveKey | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented)
    return undefined;
  const target = event.target as HTMLElement | null;
  if (!target || takesKeys(target)) return undefined;
  if (event.key === 'Enter')
    return target.matches(ROW) && !event.shiftKey ? 'open' : undefined;
  const kind = keyKind(event);
  return kind !== 'back' && target.closest(FORM) ? undefined : kind;
}

/** The kind `event`'s key names; `/` takes Shift on some layouts, a letter with Shift is not ours. */
function keyKind(event: KeyboardEvent): MailMoveKey | undefined {
  if (event.shiftKey && /^[a-z]$/i.test(event.key)) return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return Object.hasOwn(MOVE_KEYS, key) ? MOVE_KEYS[key] : undefined;
}

export interface MoveKeysOptions {
  /** The view: the keys work anywhere in it. */
  area: HTMLElement;
  /** The listed conversations, top to bottom. */
  listed(): readonly number[];
  /** The open conversation. */
  openId(): number | undefined;
  /** Whether `node` is in the open conversation, where J and K open the next one. */
  inReader(node: HTMLElement): boolean;
  /** Puts the keyboard on a row; false when it is not listed. */
  focusRow(id: number): boolean;
  /** Puts the keyboard on the open row, else the first; false with none. */
  focusList(): boolean;
  /** Opens a conversation with the keyboard in it. */
  open(id: number): void;
  /** Puts the keyboard in the open conversation; false with none. */
  focusOpen(): boolean;
  compose(): void;
  search(): void;
}

/** The conversation `step` rows from `id`, if there is one. */
function stepFrom(
  listed: readonly number[],
  id: number,
  step: 1 | -1,
): number | undefined {
  const at = listed.indexOf(id);
  return at === -1 ? undefined : listed[at + step];
}

/**
 * J and K move between conversations: on a row they move the keyboard,
 * in the open conversation they open the next or previous one, anywhere
 * else they go to the list. Enter or
 * O opens a row with the keyboard in it, Escape goes back to the list,
 * C starts a new mail and / searches mail.
 */
export function listenForMoveKeys(options: MoveKeysOptions): void {
  const { area } = options;
  area.addEventListener('keydown', (event) => {
    const kind = moveKeyOf(event);
    if (!kind) return;
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>(ROW);
    const rowId = row ? Number(row.dataset['mailId']) : undefined;
    // A held J or K moves from row to row; nothing else repeats.
    const moving =
      (kind === 'next' || kind === 'previous') && rowId !== undefined;
    if (event.repeat && !moving) {
      event.preventDefault();
      return;
    }
    const reading = rowId === undefined && options.inReader(target);
    if (!act(kind, { rowId, reading }, options)) return;
    event.preventDefault();
    didAction('mail-move-key-used');
  });
}

/** Does what `kind` asks; false when it had nothing to do. */
function act(
  kind: MailMoveKey,
  { rowId, reading }: { rowId: number | undefined; reading: boolean },
  options: MoveKeysOptions,
): boolean {
  if (kind === 'compose') options.compose();
  else if (kind === 'search') options.search();
  else if (kind === 'back') return rowId === undefined && options.focusList();
  else if (kind === 'open') {
    if (rowId !== undefined) options.open(rowId);
    else return options.focusOpen();
  } else {
    const step = kind === 'next' ? 1 : -1;
    const listed = options.listed();
    if (rowId !== undefined) {
      const to = stepFrom(listed, rowId, step);
      if (to !== undefined) options.focusRow(to);
      return true;
    }
    const open = options.openId();
    const to = open === undefined ? undefined : stepFrom(listed, open, step);
    // Outside the list and the conversation, J and K go to the list.
    if (!reading || open === undefined || !listed.includes(open))
      return options.focusList();
    if (to !== undefined) options.open(to);
  }
  return true;
}
