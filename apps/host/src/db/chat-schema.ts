import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/*
 * Tables of the chat with the AI (conversations, their messages and the
 * changes replies made) and of the artifacts it makes. `schema.ts` exports
 * them with the rest.
 */

/**
 * Conversations with the AI about the whole workspace, from the Chat view.
 * Kept until the user deletes them.
 */
export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    /** Who answered last, as a JSON `AssistantChoice`; null until then. */
    ai: text('ai'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('conversations_updated').on(table.updatedAt)],
);

/**
 * A conversation's messages, in order. `reads` are the pages and tasks a
 * reply read, as a JSON list of `ConversationRef`.
 */
export const conversationMessages = sqliteTable(
  'conversation_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    text: text('text').notNull(),
    reads: text('reads').notNull().default('[]'),
    /** Facts the reply suggested remembering, as a JSON list of `MemorySuggestion`. */
    memory: text('memory').notNull().default('[]'),
    error: text('error'),
    at: text('at').notNull(),
  },
  (table) => [
    index('conversation_messages_conversation').on(
      table.conversationId,
      table.id,
    ),
  ],
);

/**
 * What a reply changed in the workspace, so the user can undo each change.
 * `ref` is the page or task as a JSON `ConversationRef`; `undo` is what takes
 * the change back, as JSON for its `kind` (see `conversations/changes.ts`).
 */
export const replyChanges = sqliteTable(
  'reply_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    messageId: integer('message_id')
      .notNull()
      .references(() => conversationMessages.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: [
        'page-created',
        'page-edited',
        'page-renamed',
        'task-created',
        'task-updated',
        'artifact-created',
        'artifact-updated',
        'comment-added',
        'comment-replied',
        'task-comment-added',
      ],
    }).notNull(),
    ref: text('ref').notNull(),
    summary: text('summary').notNull(),
    undo: text('undo').notNull().default('{}'),
    undoneAt: text('undone_at'),
  },
  (table) => [index('reply_changes_message').on(table.messageId, table.id)],
);

/**
 * Small HTML pages the AI made, shown live in a sandboxed frame. `network`
 * is 1 once the user lets one reach the web.
 */
export const artifacts = sqliteTable(
  'artifacts',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    html: text('html').notNull(),
    network: integer('network', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('artifacts_updated').on(table.updatedAt)],
);
