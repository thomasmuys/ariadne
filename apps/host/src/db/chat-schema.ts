import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { projects } from './projects-schema.ts';

/*
 * Tables of the chat with the AI (conversations, their messages and the
 * changes replies made) and of the artifacts it makes. `schema.ts` exports
 * them with the rest.
 */

/**
 * Conversations with the AI about the whole workspace, from the Chat view.
 * Kept until the user deletes them. `project_id` is the project a
 * conversation belongs to: the one chosen when it started, or where it was
 * moved; null for none, and once that project is deleted.
 */
export const conversations = sqliteTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    /** Who answered last, as a JSON `AssistantChoice`; null until then. */
    ai: text('ai'),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('conversations_updated').on(table.updatedAt),
    index('conversations_project').on(table.projectId),
  ],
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
    /** On a reply: who was asked for it, as a JSON `AssistantChoice`. */
    ai: text('ai'),
    /** On a reply: another answer to its question shows in its place. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    /** On a reply: what it was told, as a JSON `Told`. */
    told: text('told'),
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
 * What a question carried, in order. `kind` is `file` (a stored file, by
 * `ref_id`, read as `type`) or the page, task or conversation `ref_id`,
 * named as it was then. `text` is a file's text as read for the first reply,
 * kept so later questions in the conversation can send it again; null for
 * pictures and items, and until read. Stored files it names stay out of the
 * File archive, since every table is searched for their ids.
 */
export const conversationAttachments = sqliteTable(
  'conversation_attachments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    messageId: integer('message_id')
      .notNull()
      .references(() => conversationMessages.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: ['file', 'page', 'task', 'conversation'],
    }).notNull(),
    refId: text('ref_id').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: ['picture', 'pdf', 'text'] }),
    size: integer('size'),
    leftOut: integer('left_out', { mode: 'boolean' }).notNull().default(false),
    text: text('text'),
  },
  (table) => [
    index('conversation_attachments_message').on(table.messageId, table.id),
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
        'project-created',
        'project-updated',
        'project-moved',
        'page-created',
        'page-edited',
        'page-renamed',
        'page-duplicated',
        'page-moved',
        'page-icon-changed',
        'page-restored',
        'task-created',
        'task-updated',
        'artifact-created',
        'artifact-updated',
        'comment-added',
        'comment-replied',
        'task-comment-added',
        'mail-moved',
        'mail-unread',
        'mail-read',
        'mail-snoozed',
        'mail-reply-drafted',
        'mail-draft-created',
        'rows-added',
        'default-template-set',
        'rows-updated',
        'property-added',
        'property-changed',
        'property-deleted',
        'shared-file-added',
        'shared-folder-made',
        'shared-file-renamed',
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
