import { z } from 'zod';

/**
 * Conversations: chats with the AI about the whole workspace, from the Chat
 * view. The host keeps them and answers through the user's own Claude Code
 * sign-in, so replies use their Claude subscription, never an API key. The
 * model reads and creates pages and tasks with the tools agents get over MCP.
 */

export const ConversationId = z.uuid();
export type ConversationId = z.infer<typeof ConversationId>;

/** Longest question, in characters. */
export const MAX_CONVERSATION_TEXT_CHARS = 20_000;

export const ConversationText = z
  .string()
  .max(MAX_CONVERSATION_TEXT_CHARS)
  .transform((text) => text.trim())
  .pipe(z.string().min(1));

export const ConversationTitle = z
  .string()
  .max(200)
  .transform((title) => title.trim())
  .pipe(z.string().min(1));

/** A page or task a reply read or created, as it was titled then. */
export const ConversationRef = z.object({
  kind: z.enum(['page', 'task']),
  id: z.uuid(),
  /** A task's title starts with its key, such as `T-12`. */
  title: z.string().max(600),
});
export type ConversationRef = z.infer<typeof ConversationRef>;

/** `answering` while the AI works on a reply. */
export const ConversationStatus = z.enum(['idle', 'answering']);
export type ConversationStatus = z.infer<typeof ConversationStatus>;

export const Conversation = z.object({
  id: ConversationId,
  title: z.string(),
  status: ConversationStatus,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Conversation = z.infer<typeof Conversation>;

export const ConversationMessage = z.object({
  id: z.number().int().positive(),
  role: z.enum(['user', 'assistant']),
  /** Markdown; links to items read `[Title](ariadne:page/<id>)`. */
  text: z.string(),
  /** Pages and tasks the reply read, in the order it read them. */
  reads: z.array(ConversationRef),
  /** Pages and tasks the reply created. */
  created: z.array(ConversationRef),
  /** Why a reply stopped short, in words for the user. */
  error: z.string().nullable(),
  at: z.iso.datetime(),
});
export type ConversationMessage = z.infer<typeof ConversationMessage>;

export const ConversationMethods = {
  /** Every conversation, most recently active first. */
  'conversations.list': {
    params: z.object({}).default({}),
    result: z.array(Conversation),
  },
  'conversations.get': {
    params: z.object({ id: ConversationId }),
    result: z.object({
      conversation: Conversation,
      messages: z.array(ConversationMessage),
    }),
  },
  /**
   * Asks a question. A new id starts a conversation. The reply arrives as
   * events; the answer comes once the question is stored.
   */
  'conversations.send': {
    params: z.object({ id: ConversationId, text: ConversationText }),
    result: Conversation,
  },
  /** Stops a reply that is on its way; does nothing otherwise. */
  'conversations.stop': {
    params: z.object({ id: ConversationId }),
    result: Conversation,
  },
  'conversations.rename': {
    params: z.object({ id: ConversationId, title: ConversationTitle }),
    result: Conversation,
  },
  'conversations.delete': {
    params: z.object({ id: ConversationId }),
    result: z.object({ deleted: z.boolean() }),
  },
} as const;

/** Sent to every client: conversations change on their own as replies come. */
export const ConversationEvents = [
  /** A conversation started, was renamed, or started or stopped answering. */
  z.object({
    type: z.literal('event'),
    event: z.literal('conversations.changed'),
    data: z.object({ conversation: Conversation }),
  }),
  z.object({
    type: z.literal('event'),
    event: z.literal('conversations.deleted'),
    data: z.object({ id: ConversationId }),
  }),
  /** A message was stored: a question, or a finished reply. */
  z.object({
    type: z.literal('event'),
    event: z.literal('conversation.message'),
    data: z.object({
      conversationId: ConversationId,
      message: ConversationMessage,
    }),
  }),
  /**
   * A reply on its way: more `text`, or a `step` it took, such as reading a
   * page. The stored reply replaces all of it.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('conversation.progress'),
    data: z.object({
      conversationId: ConversationId,
      text: z.string().optional(),
      step: z.string().optional(),
    }),
  }),
] as const;
