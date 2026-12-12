import { isTextField } from '../../dom.ts';
import { didAction } from '../../tips/actions.ts';

/** What a key does in Needs you. */
export type NeedsYouKey =
  | 'next'
  | 'previous'
  | 'allow'
  | 'deny'
  | 'open'
  | 'done'
  | 'unread'
  | 'pick'
  | 'pickAll'
  | 'back';

/** The keys, as the Ctrl+/ sheet lists them. */
const KEYS: Record<string, NeedsYouKey> = {
  j: 'next',
  ArrowDown: 'next',
  k: 'previous',
  ArrowUp: 'previous',
  a: 'allow',
  d: 'deny',
  o: 'open',
  e: 'done',
  u: 'unread',
  x: 'pick',
  Escape: 'back',
};

/**
 * A control that takes letters, Escape or arrows itself: a field, an open
 * menu, a dialog.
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
 * The one key held with a modifier: Ctrl+A (Cmd+A) in the list selects
 * every item. Elsewhere it selects text, as it always does.
 */
function withModifier(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  inList: boolean,
): NeedsYouKey | undefined {
  const command = event.ctrlKey || event.metaKey;
  return inList && command && !event.shiftKey && event.key.toLowerCase() === 'a'
    ? 'pickAll'
    : undefined;
}

/**
 * What a key press in Needs you does, or undefined: keys typed in a field,
 * held with Ctrl, Alt, Cmd or Shift (but Ctrl+A in the list), or taken
 * by another control are left alone. The arrows move only from the list,
 * where they don't scroll anything else.
 */
export function needsYouKeyOf(
  event: Pick<
    KeyboardEvent,
    'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'defaultPrevented'
  > & { target: EventTarget | null },
  inList: boolean,
): NeedsYouKey | undefined {
  const target = event.target;
  if (target instanceof HTMLElement && takesKeys(target)) return undefined;
  if (event.defaultPrevented || event.altKey) return undefined;
  if (event.ctrlKey || event.metaKey || event.shiftKey)
    return withModifier(event, inList);
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !inList)
    return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return Object.hasOwn(KEYS, key) ? KEYS[key] : undefined;
}

/**
 * Listens for Needs you's keys in `area`: each runs its handler, which says
 * whether it did anything. A held J or K moves on; nothing else repeats.
 */
export function listenForKeys(
  area: HTMLElement,
  inList: () => boolean,
  handlers: Record<NeedsYouKey, () => boolean>,
): void {
  area.addEventListener('keydown', (event) => {
    const key = needsYouKeyOf(event, inList());
    if (!key) return;
    if (event.repeat && key !== 'next' && key !== 'previous') return;
    if (!handlers[key]()) return;
    event.preventDefault();
    didAction('needs-you-key-used');
  });
}
