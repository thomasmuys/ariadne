import { ConversationId } from '@ariadne/contracts';
import type { Editor, Range } from '@tiptap/core';
import { insertLinkChip, linkChipNode, refreshLinkChips } from './link-chip.ts';

/** Name of the node for a link to a chat conversation. */
export const CONVERSATION_LINK_NODE = 'conversationLink';

/**
 * A link to a conversation in the Chat view, shown as a chip with its
 * current title, like a page link but marked as a conversation. `title`
 * keeps the title it had when linked.
 */
export const ConversationLink = linkChipNode({
  name: CONVERSATION_LINK_NODE,
  idAttribute: 'conversationId',
  dataAttribute: 'conversation-link',
  className: 'page-link conversation-link',
  valid: (id): id is string => ConversationId.safeParse(id).success,
  goneText: 'Deleted conversation',
  goneTitle: 'This conversation was deleted',
  openTitle: 'Open conversation',
  kindLabel: 'conversation',
});

/** Shows every conversation chip's current title again. */
export function refreshConversationLinks(editor: Editor): void {
  refreshLinkChips(editor, CONVERSATION_LINK_NODE);
}

/** Replaces `range` (the typed `[[query`) with a link to a conversation. */
export function insertConversationLink(
  editor: Editor,
  range: Range,
  conversation: { id: string; title: string },
): boolean {
  return insertLinkChip(editor, range, CONVERSATION_LINK_NODE, {
    conversationId: conversation.id,
    title: conversation.title,
  });
}
