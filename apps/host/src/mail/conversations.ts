import type { MailFolder } from '@ariadne/contracts';

/** What ties a kept message to the others in its conversation. */
export interface ThreadLinks {
  id: number;
  folder: MailFolder;
  /** Its Message-ID; null or '' for none. */
  messageId: string | null;
  /** The In-Reply-To header's Message-ID; null or '' for none. */
  inReplyTo: string | null;
  /** The References header's Message-IDs, space-separated. */
  refs: string | null;
  /** The server's thread id (Gmail's X-GM-THRID); null or '' for none. */
  threadId: string | null;
}

/**
 * Which conversation each message is in, by message id. Messages are in
 * one conversation when one names another in In-Reply-To or References,
 * when both name the same earlier message (kept or not), or when the
 * server put them in one thread. A conversation is known by its first
 * inbox message, which stays as new mail comes in; one with no inbox
 * message by its first message. Subjects never join messages: two mails
 * both called "Hello" are not one conversation.
 */
export function conversationKeys(
  messages: readonly ThreadLinks[],
): Map<number, number> {
  const parent = new Map<string, string>();
  const root = (node: string): string => {
    let at = node;
    for (;;) {
      const up = parent.get(at);
      if (up === undefined || up === at) break;
      // Halving keeps every chain short, whatever order links come in.
      const grand = parent.get(up) ?? up;
      parent.set(at, grand);
      at = grand;
    }
    return at;
  };
  const join = (a: string, b: string) => {
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const message of messages) {
    const node = `#${message.id}`;
    parent.set(node, root(node));
    for (const id of linkedIds(message)) join(node, `<${id}`);
    if (message.threadId) join(node, `t${message.threadId}`);
  }
  const best = new Map<string, ThreadLinks>();
  for (const message of messages) {
    const group = root(`#${message.id}`);
    const kept = best.get(group);
    if (!kept || ranksBefore(message, kept)) best.set(group, message);
  }
  const keys = new Map<number, number>();
  for (const message of messages) {
    const first = best.get(root(`#${message.id}`));
    keys.set(message.id, first?.id ?? message.id);
  }
  return keys;
}

/** The Message-IDs a message names: its own, the one it answers, its references. */
function linkedIds(message: ThreadLinks): string[] {
  const ids = [message.messageId, message.inReplyTo];
  if (message.refs) ids.push(...message.refs.split(' '));
  return ids.filter((id): id is string => !!id);
}

/** An inbox message names its conversation before a sent one; then the first. */
function ranksBefore(a: ThreadLinks, b: ThreadLinks): boolean {
  const inboxA = a.folder === 'inbox';
  const inboxB = b.folder === 'inbox';
  if (inboxA !== inboxB) return inboxA;
  return a.id < b.id;
}
