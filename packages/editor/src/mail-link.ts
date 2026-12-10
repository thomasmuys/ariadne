import { MessageIdHeader } from '@ariadne/contracts';
import type { Editor, Range } from '@tiptap/core';
import { insertLinkChip, linkChipNode, refreshLinkChips } from './link-chip.ts';

/** Name of the node for a link to a mail message. */
export const MAIL_LINK_NODE = 'mailLink';

/**
 * A link to a message in the Mail view, shown as a chip with its subject.
 * It keeps the message's Message-ID, which survives a resync, and `title`
 * keeps the subject it had when linked.
 */
export const MailLink = linkChipNode({
  name: MAIL_LINK_NODE,
  idAttribute: 'messageId',
  dataAttribute: 'mail-link',
  className: 'page-link mail-link',
  valid: (id): id is string => MessageIdHeader.safeParse(id).success,
  goneText: 'Message no longer in the inbox',
  goneTitle: 'This message is no longer in the inbox',
  openTitle: 'Open in Mail',
  kindLabel: 'mail',
});

/** Shows every mail chip's current subject again. */
export function refreshMailLinks(editor: Editor): void {
  refreshLinkChips(editor, MAIL_LINK_NODE);
}

/** Replaces `range` (the typed `[[query`) with a link to a message. */
export function insertMailLink(
  editor: Editor,
  range: Range,
  message: { messageId: string; subject: string },
): boolean {
  return insertLinkChip(editor, range, MAIL_LINK_NODE, {
    messageId: message.messageId,
    title: message.subject,
  });
}
