import { z } from 'zod';
import { Told } from './agent-told.ts';
import { AddedConnectionId, isAddedConnection } from './connection-ids.ts';
import {
  AttachmentInput,
  ConversationAttachment,
  MAX_ATTACHMENTS,
} from './conversation-attachments.ts';
import { identityConnection, type Identity } from './identities.ts';
import { MemorySuggestion } from './memory.ts';
import { MemoryScope } from './project-memory.ts';
import { PageId, YjsUpdate } from './pages.ts';
import { AiChoice, ModelId } from './models.ts';
import { FolderPath, ProjectId } from './projects.ts';
import { MAX_NARROWED_HITS, SearchSpan } from './search-scope.ts';

/**
 * Conversations: chats with the assistant about the whole workspace, in the
 * Assistant view or the side panel beside a page. The host keeps them and
 * answers through the user's own Claude Code sign-in, or with a local model
 * from Settings > AI. Every provider reads and changes pages
 * and tasks with the tools agents get over MCP, and every change it makes
 * can be undone.
 */

export const ConversationId = z.uuid();
export type ConversationId = z.infer<typeof ConversationId>;

/** How a page links to a conversation: `[Title](ariadne:conversation/<id>)`. */
export const CONVERSATION_LINK_PREFIX = 'ariadne:conversation/';

/** Longest question, in characters. */
export const MAX_CONVERSATION_TEXT_CHARS = 20_000;

export const ConversationText = z
  .string()
  .max(MAX_CONVERSATION_TEXT_CHARS)
  .transform((text) => text.trim())
  .pipe(z.string().min(1));

/** Most of the selected text sent with a question about the open page. */
export const MAX_SELECTION_CHARS = 20_000;

/**
 * The page open beside the assistant, sent along with a question so the
 * reply can read and change it. The host reads the page itself.
 */
export const ConversationPage = z.object({
  id: z.uuid(),
  /** Text the user has selected on the page, if any. */
  selection: z.string().max(MAX_SELECTION_CHARS).optional(),
});
export type ConversationPage = z.infer<typeof ConversationPage>;

/**
 * Who answers in a conversation: Claude through the user's own Claude Code
 * sign-in, a model on their ChatGPT plan through their own Codex sign-in,
 * a model on their GitHub Copilot subscription through Copilot CLI, a
 * Gemini model through Gemini CLI on their Google sign-in (`model` left
 * out for each tool's own default), Antigravity CLI on their Google
 * sign-in with its own default model, or a model on the local server.
 * Never an API key. `connection` names an added connection of that tool,
 * with its own sign-in; left out, the tool's own.
 */
export const AssistantChoice = z.union([
  z.object({
    provider: z.literal('claude'),
    model: ModelId.optional(),
    connection: AddedConnectionId.optional(),
  }),
  z.object({
    provider: z.literal('codex'),
    model: ModelId.optional(),
    connection: AddedConnectionId.optional(),
  }),
  z.object({
    provider: z.literal('gemini'),
    model: ModelId.optional(),
    connection: AddedConnectionId.optional(),
  }),
  z.object({ provider: z.literal('antigravity') }),
  z.object({ provider: z.literal('copilot'), model: ModelId.optional() }),
  AiChoice,
]);
export type AssistantChoice = z.infer<typeof AssistantChoice>;

/**
 * `choice` as `identity` answers it: on the identity's connection of the
 * chosen tool, whatever connection the choice named. A local model has no
 * sign-in, and Antigravity CLI and Copilot CLI one each, so those stay.
 */
export function onIdentity(
  choice: AssistantChoice,
  identity: Pick<Identity, 'connections'>,
): AssistantChoice {
  if (
    choice.provider === 'local' ||
    choice.provider === 'antigravity' ||
    choice.provider === 'copilot'
  )
    return choice;
  const connection = identityConnection(identity, choice.provider);
  const added = isAddedConnection(connection) ? { connection } : {};
  const model = choice.model === undefined ? {} : { model: choice.model };
  if (choice.provider === 'gemini')
    return { provider: 'gemini', ...model, ...added };
  return choice.provider === 'codex'
    ? { provider: 'codex', ...model, ...added }
    : { provider: 'claude', ...model, ...added };
}

export const ConversationTitle = z
  .string()
  .max(200)
  .transform((title) => title.trim())
  .pipe(z.string().min(1));

/**
 * A project, page, task, artifact, mail or shared file a reply read or changed, as
 * it was titled then. A mail conversation goes by its id in the inbox list,
 * a new mail draft by its uuid, a file in a project's shared folder by its
 * full path.
 */
export const ConversationRef = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('project'),
    id: ProjectId,
    title: z.string().max(600),
  }),
  z.object({
    kind: z.enum(['page', 'task', 'artifact', 'mail', 'mail-draft']),
    id: z.union([z.uuid(), z.string().regex(/^[1-9]\d{0,15}$/)]),
    /** A task's title starts with its key, such as `T-12`. */
    title: z.string().max(600),
  }),
  z.object({
    kind: z.literal('file'),
    id: FolderPath,
    title: z.string().max(600),
  }),
]);
export type ConversationRef = z.infer<typeof ConversationRef>;

/** What kind of change a reply made, which says how undo takes it back. */
export const ReplyChangeKind = z.enum([
  'project-created',
  'project-updated',
  'project-moved',
  /** Undo moves the page to the trash. */
  'page-created',
  /** Content added or replaced; undo reverses that Yjs update. */
  'page-edited',
  /** Undo gives the page its old title. */
  'page-renamed',
  'page-duplicated',
  'page-moved',
  /** Undo deletes the task. */
  'task-created',
  /** Undo puts back the fields, title and place the update changed. */
  'task-updated',
  /** Undo deletes the artifact; pages that embed it say it is gone. */
  'artifact-created',
  /** Undo puts back its title and HTML, unless it changed again since. */
  'artifact-updated',
  /** Undo deletes the thread and takes its mark off the page. */
  'comment-added',
  /** Undo deletes the reply, and closes the thread again if it reopened it. */
  'comment-replied',
  /** Undo deletes the comment from the task's activity. */
  'task-comment-added',
  /** Undo moves the archived or deleted conversation back to the inbox. */
  'mail-moved',
  /** Undo marks the mail read again. */
  'mail-unread',
  'mail-read',
  /** Undo puts back the snooze the conversation had, or none. */
  'mail-snoozed',
  /** Undo puts the reply draft back as it was. */
  'mail-reply-drafted',
  /** Undo throws the new mail draft away. */
  'mail-draft-created',
  /** Undo moves the rows, row templates or database copy the reply added to the trash. */
  'rows-added',
  /** Undo puts back the template new rows started from. */
  'default-template-set',
  /** Undo puts back the values and titles the reply changed. */
  'rows-updated',
  /** Undo deletes the property. */
  'property-added',
  /** Undo puts back its name, format, or type and values. */
  'property-changed',
  /** Undo puts the property back with its values. */
  'property-deleted',
  /** Undo deletes the file the reply wrote, unless it changed since. */
  'shared-file-added',
  /** Undo deletes the folder the reply made, while it is empty. */
  'shared-folder-made',
  /** Undo gives the file or folder its old name back. */
  'shared-file-renamed',
]);
export type ReplyChangeKind = z.infer<typeof ReplyChangeKind>;

/** A change a reply made to the workspace, listed under it with Undo. */
export const ReplyChange = z.object({
  id: z.number().int().positive(),
  kind: ReplyChangeKind,
  /** The page or task it changed, as titled right after. */
  ref: ConversationRef,
  /** What it did, in words for the user, such as `Added to`. */
  summary: z.string().max(700),
  /** True once the user took it back. */
  undone: z.boolean(),
});
export type ReplyChange = z.infer<typeof ReplyChange>;

/** `answering` while the AI works on a reply. */
export const ConversationStatus = z.enum(['idle', 'answering']);
export type ConversationStatus = z.infer<typeof ConversationStatus>;

export const Conversation = z.object({
  id: ConversationId,
  title: z.string(),
  status: ConversationStatus,
  /** Who answered last; null until a reply was asked for. */
  ai: AssistantChoice.nullable(),
  /**
   * The project it belongs to: the one chosen when it started, or where it
   * was moved. Its replies sign in as that project's identity and are told
   * about it. Null for none: those follow the project chosen when asked.
   */
  projectId: ProjectId.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Conversation = z.infer<typeof Conversation>;

/** A message's id: questions and answers count up together. */
export const ConversationMessageId = z.number().int().positive();

/** Completed workspace calls. Keep labels only, never arguments or results. */
export const ReplyToolsUsed = z
  .array(
    z.object({
      label: z.string().max(200),
      failed: z.boolean(),
      /** Text streamed between this call and the preceding one. */
      newGroup: z.boolean(),
    }),
  )
  .max(64);
export type ReplyToolsUsed = z.infer<typeof ReplyToolsUsed>;

export const ConversationMessage = z.object({
  id: ConversationMessageId,
  role: z.enum(['user', 'assistant']),
  /** Markdown; links to items read `[Title](ariadne:page/<id>)`. */
  text: z.string(),
  /**
   * Pages and tasks the reply read, in the order it read them. On a
   * question: the page it was asked about.
   */
  reads: z.array(ConversationRef),
  /** What the reply changed, in the order it changed it. */
  changes: z.array(ReplyChange),
  tools: ReplyToolsUsed.optional(),
  /** On a question: the files, pictures and items attached to it. */
  attachments: z.array(ConversationAttachment),
  /** Facts the reply suggested remembering, in the order it suggested them. */
  memory: z.array(MemorySuggestion),
  /** Why a reply stopped short, in words for the user. */
  error: z.string().nullable(),
  /** On a reply: who was asked for it; null on questions and older replies. */
  ai: AssistantChoice.nullable(),
  /**
   * On a reply: true while another answer to the same question shows in
   * its place (asked again, or flipped to). Hidden answers stay out of what
   * later replies read.
   */
  hidden: z.boolean(),
  /**
   * On a reply: what it was told of the project and the user (Instructions
   * and Memory pages); null on questions, tests and older replies.
   */
  told: Told.nullable(),
  at: z.iso.datetime(),
});
export type ConversationMessage = z.infer<typeof ConversationMessage>;

/** A conversation a search found, with a piece of its text around the match. */
export const ConversationSearchHit = z.object({
  id: ConversationId,
  title: z.string(),
  /**
   * Around the match in the message that matched best, matched words
   * between MATCH_START and MATCH_END; plain text. Empty when only the
   * title matched or nothing was typed.
   */
  snippet: z.string(),
  /** The message the snippet is from, to open the conversation at; null with no snippet. */
  messageId: z.number().int().nullable(),
  /** The project it belongs to; null for none. */
  projectId: ProjectId.nullable(),
  updatedAt: z.iso.datetime(),
});
export type ConversationSearchHit = z.infer<typeof ConversationSearchHit>;

export const ConversationMethods = {
  /** Every conversation, most recently active first. */
  'conversations.list': {
    params: z.object({}).default({}),
    result: z.array(Conversation),
  },
  /**
   * Conversations whose title and messages hold every word of `query`, at
   * the start of a word, title matches first; with no words, the most
   * recently active. `after` and `before` keep to when they were last
   * active.
   */
  'conversations.search': {
    params: SearchSpan.extend({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(MAX_NARROWED_HITS).default(5),
    }),
    result: z.array(ConversationSearchHit),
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
    params: z.object({
      id: ConversationId,
      text: ConversationText,
      /** Who answers; left out, Claude Code's own default. */
      ai: AssistantChoice.optional(),
      /** The page the question is about, from the assistant panel. */
      page: ConversationPage.optional(),
      /** Files, pictures, pages, tasks and conversations sent along. */
      attachments: z.array(AttachmentInput).max(MAX_ATTACHMENTS).default([]),
      /**
       * The project chosen when it is asked. A new conversation belongs to
       * it. The reply signs in as the identity of the conversation's own
       * project, or of this one while it has none; left out or null, as the
       * default identity.
       */
      projectId: ProjectId.nullable().optional(),
      /**
       * Edit: the conversation's last question, which this one replaces,
       * with every answer to it. What those answers changed stays.
       */
      replaces: ConversationMessageId.optional(),
    }),
    result: Conversation,
  },
  /**
   * Asks the last question again, of `ai` or whoever gave `answerId`. The
   * answers it had stay, hidden, to flip back to; the new one shows. Only
   * an answer to the conversation's last question can be asked again.
   */
  'conversations.retry': {
    params: z.object({
      answerId: ConversationMessageId,
      ai: AssistantChoice.optional(),
      projectId: ProjectId.nullable().optional(),
    }),
    result: Conversation,
  },
  /**
   * Shows answer `answerId` in place of the other answers to its question,
   * so later replies read it. Answers with every answer to that question.
   */
  'conversations.showAnswer': {
    params: z.object({ answerId: ConversationMessageId }),
    result: z.object({
      conversationId: ConversationId,
      answers: z.array(ConversationMessage),
    }),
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
  /**
   * Moves a conversation into project `projectId`, or out of every project
   * with null. Its later replies sign in as that project's identity and are
   * told about it; what it said so far stays.
   */
  'conversations.move': {
    params: z.object({ id: ConversationId, projectId: ProjectId.nullable() }),
    result: Conversation,
  },
  'conversations.delete': {
    params: z.object({ id: ConversationId }),
    result: z.object({ deleted: z.boolean() }),
  },
  /**
   * Takes back one change a reply made. Answers with that reply as it is
   * now; undoing a change twice does nothing more.
   */
  'conversations.undo': {
    params: z.object({ changeId: z.number().int().positive() }),
    result: z.object({
      conversationId: ConversationId,
      message: ConversationMessage,
    }),
  },
  /**
   * Saves a fact a reply suggested to a Memory page (the user's own, or
   * the conversation's project's), or dismisses it.
   * `index` is its place in the reply's `memory`. Answers with that reply as
   * it is now; a suggestion already answered stays as it is.
   */
  'conversations.answerMemory': {
    params: z.object({
      messageId: z.number().int().positive(),
      index: z.number().int().min(0).max(100),
      save: z.boolean(),
      /**
       * Where to save it, in a project's chat: **This project** or
       * **Everywhere**. Left out, where the reply suggested.
       */
      scope: MemoryScope.optional(),
    }),
    result: z.object({
      conversationId: ConversationId,
      message: ConversationMessage,
    }),
  },
  /**
   * Adds answer `answerId` to the end of page `pageId`, under a line that
   * links back to its conversation. Answers with the Yjs update that takes
   * it out again, for Undo.
   */
  'conversations.saveToPage': {
    params: z.object({
      answerId: z.number().int().positive(),
      pageId: PageId,
    }),
    result: z.object({ undo: YjsUpdate }),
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
  /** A message was stored (a question, or a finished reply), or one of its changes was undone. */
  z.object({
    type: z.literal('event'),
    event: z.literal('conversation.message'),
    data: z.object({
      conversationId: ConversationId,
      message: ConversationMessage,
    }),
  }),
  /** Messages were taken out, when a question was edited. */
  z.object({
    type: z.literal('event'),
    event: z.literal('conversation.removed'),
    data: z.object({
      conversationId: ConversationId,
      ids: z.array(ConversationMessageId),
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
