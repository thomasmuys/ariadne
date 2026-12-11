import type { MailReplyKind } from '@ariadne/contracts';
import { isTextField } from '../dom.ts';
import { didAction } from '../tips/actions.ts';

/** The keys that answer a message, as the Ctrl+/ sheet lists them. */
export const REPLY_KEYS: Record<string, MailReplyKind> = {
  r: 'reply',
  a: 'replyAll',
  f: 'forward',
};

/**
 * What a key press in the inbox or the reader starts, or undefined. Keys
 * typed in a field, or held with Ctrl, Alt or Cmd, are left alone.
 */
export function replyKeyKind(event: KeyboardEvent): MailReplyKind | undefined {
  if (event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const target = event.target as HTMLElement | null;
  if (isTextField(target) || target?.isContentEditable) return undefined;
  const key = event.key.toLowerCase();
  return Object.hasOwn(REPLY_KEYS, key) ? REPLY_KEYS[key] : undefined;
}

/**
 * R, A and F in `area` answer the message whose card has the keyboard, or
 * else the open conversation's newest inbox message.
 */
export function listenForReplyKeys(
  area: HTMLElement,
  answer: (kind: MailReplyKind, id: number | undefined) => void,
): void {
  area.addEventListener('keydown', (event) => {
    const kind = replyKeyKind(event);
    if (!kind || event.repeat || event.shiftKey) return;
    const card = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-message-id]',
    );
    event.preventDefault();
    didAction('mail-reply-key-used');
    answer(kind, card ? Number(card.dataset['messageId']) : undefined);
  });
}
