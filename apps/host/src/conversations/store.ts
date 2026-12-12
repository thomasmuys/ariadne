import {
  AssistantChoice,
  ConversationRef,
  ReplyToolsUsed,
  type ConversationAttachment,
  MemorySuggestion,
  type MemoryScope,
  type ConversationMessage,
  type ReplyChange,
  type Told,
} from '@ariadne/contracts';
import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import {
  conversationMessages,
  conversations,
  projects,
  replyChanges,
} from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import { readTold } from '../project-context/told-json.ts';
import { attachmentsOf, insertAttachments } from './attachment-rows.ts';
import type { ReplyProject } from './prompt.ts';
import { Undo, type NewChange } from './changes.ts';
import type { StoredChange } from './undo.ts';

export type ConversationRow = typeof conversations.$inferSelect;

/** A message before it is stored, with the changes a reply made. */
export type NewMessage = Omit<
  ConversationMessage,
  'id' | 'at' | 'changes' | 'attachments' | 'ai' | 'hidden' | 'told'
> & {
  /** On a reply: who was asked for it. */
  ai?: AssistantChoice | undefined;
  /** On a reply: what it was told. */
  told?: Told | null | undefined;
  changes: NewChange[];
  /** What a question carried; none for replies. */
  attachments?: readonly ConversationAttachment[];
};

/** Longest title made from a question. */
const MAX_TITLE_CHARS = 80;

/** The first line of a question, as its conversation's title. */
export function titleFrom(question: string): string {
  const line =
    question.split(/\r?\n|\r|\u2028|\u2029/).find((l) => l.trim()) ?? question;
  const title = line.trim();
  return title.length > MAX_TITLE_CHARS
    ? `${title.slice(0, MAX_TITLE_CHARS - 1)}…`
    : title;
}

const Refs = ConversationRef.array();
const Suggestions = MemorySuggestion.array();

/** Stored JSON, or undefined when it does not parse. */
function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** Stored refs; a row written by a newer build that does not parse shows none. */
function refs(json: string): ConversationRef[] {
  const found = Refs.safeParse(parsed(json));
  return found.success ? found.data : [];
}

/** Stored suggestions; ones written by a newer build that do not parse show none. */
function suggestions(json: string): MemorySuggestion[] {
  const found = Suggestions.safeParse(parsed(json));
  return found.success ? found.data : [];
}

/** Who answered last; null for none, or one written by a newer build that does not parse. */
export function storedChoice(json: string | null): AssistantChoice | null {
  if (json === null) return null;
  const value = parsed(json);
  // Before subscriptions only, Claude through a key was `anthropic`.
  const found = AssistantChoice.safeParse(
    isAnthropic(value) ? { ...value, provider: 'claude' } : value,
  );
  return found.success ? found.data : null;
}

const isAnthropic = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  (value as { provider?: unknown }).provider === 'anthropic';

type ChangeRow = typeof replyChanges.$inferSelect;

/** A stored change as clients see it; one that does not parse is left out. */
function replyChange(row: ChangeRow): ReplyChange | undefined {
  const ref = ConversationRef.safeParse(parsed(row.ref));
  if (!ref.success) return undefined;
  return {
    id: row.id,
    kind: row.kind,
    ref: ref.data,
    summary: row.summary,
    undone: row.undoneAt !== null,
  };
}

/** The stored side of conversations: their rows and messages. */
export class ConversationStore {
  readonly #db: WorkspaceDb;
  readonly #now: () => Date;

  constructor(db: WorkspaceDb, now: () => Date) {
    this.#db = db;
    this.#now = now;
  }

  /** Most recently active first. */
  list(): ConversationRow[] {
    return this.#db
      .select()
      .from(conversations)
      .orderBy(desc(conversations.updatedAt), desc(conversations.createdAt))
      .all();
  }

  find(id: string): ConversationRow | undefined {
    return this.#db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .get();
  }

  require(id: string): ConversationRow {
    const row = this.find(id);
    if (!row) throw new RpcError('bad_request', 'That conversation is gone');
    return row;
  }

  /**
   * Starts conversation `id` in project `projectId`, or in none when null
   * or when that project is gone.
   */
  create(
    id: string,
    title: string,
    projectId: string | null = null,
  ): ConversationRow {
    const now = this.#now().toISOString();
    const row = {
      id,
      title,
      ai: null,
      projectId: projectId && this.project(projectId) ? projectId : null,
      createdAt: now,
      updatedAt: now,
    };
    this.#db.insert(conversations).values(row).run();
    return row;
  }

  /** Remembers who answers in conversation `id`. */
  choose(id: string, ai: AssistantChoice): void {
    this.#db
      .update(conversations)
      .set({ ai: JSON.stringify(ai) })
      .where(eq(conversations.id, id))
      .run();
  }

  /** Project `id`'s name and icon, or undefined once it is deleted. */
  project(id: string): ReplyProject | undefined {
    return this.#db
      .select({ id: projects.id, name: projects.name, icon: projects.icon })
      .from(projects)
      .where(eq(projects.id, id))
      .get();
  }

  /**
   * Puts conversation `id` in project `projectId`, or in none with null.
   * Its place in the list, by when it was last active, stays.
   */
  move(id: string, projectId: string | null): ConversationRow {
    this.require(id);
    if (projectId !== null && !this.project(projectId))
      throw new RpcError('bad_request', 'That project is gone');
    this.#db
      .update(conversations)
      .set({ projectId })
      .where(eq(conversations.id, id))
      .run();
    return this.require(id);
  }

  rename(id: string, title: string): ConversationRow {
    this.require(id);
    this.#db
      .update(conversations)
      .set({ title })
      .where(eq(conversations.id, id))
      .run();
    return this.require(id);
  }

  delete(id: string): boolean {
    return (
      this.#db.delete(conversations).where(eq(conversations.id, id)).run()
        .changes > 0
    );
  }

  messages(id: string): ConversationMessage[] {
    const rows = this.#db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, id))
      .orderBy(asc(conversationMessages.id))
      .all();
    const ids = rows.map((row) => row.id);
    const changes = this.#changesOf(ids);
    const attachments = attachmentsOf(this.#db, ids);
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      text: row.text,
      reads: refs(row.reads),
      ...(row.tools && {
        tools: ReplyToolsUsed.safeParse(parsed(row.tools)).data,
      }),
      changes: changes.get(row.id) ?? [],
      memory: suggestions(row.memory),
      attachments: attachments.get(row.id) ?? [],
      error: row.error,
      ai: row.role === 'assistant' ? storedChoice(row.ai) : null,
      hidden: row.hidden,
      told: readTold(row.told),
      at: row.at,
    }));
  }

  /**
   * Shows answer `answerId` and hides the other answers in `answers` (its
   * question's), or hides them all when `answerId` is undefined.
   */
  showAnswer(answers: readonly number[], answerId: number | undefined): void {
    this.#db.transaction((tx) => {
      tx.update(conversationMessages)
        .set({ hidden: true })
        .where(inArray(conversationMessages.id, [...answers]))
        .run();
      if (answerId !== undefined)
        tx.update(conversationMessages)
          .set({ hidden: false })
          .where(eq(conversationMessages.id, answerId))
          .run();
    });
  }

  /**
   * Takes message `fromId` of conversation `id` out, and every message after
   * it, with what they carried and their undo records. Answers with the ids
   * taken out.
   */
  dropFrom(id: string, fromId: number): number[] {
    return this.#db
      .delete(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, id),
          gte(conversationMessages.id, fromId),
        ),
      )
      .returning({ id: conversationMessages.id })
      .all()
      .map((row) => row.id)
      .sort((a, b) => a - b);
  }

  /** One message, with the conversation it is in. */
  message(messageId: number): {
    conversationId: string;
    message: ConversationMessage;
  } {
    const row = this.#db
      .select({ conversationId: conversationMessages.conversationId })
      .from(conversationMessages)
      .where(eq(conversationMessages.id, messageId))
      .get();
    const message =
      row && this.messages(row.conversationId).find((m) => m.id === messageId);
    if (!row || !message)
      throw new RpcError('bad_request', 'That conversation is gone');
    return { conversationId: row.conversationId, message };
  }

  #changesOf(messageIds: number[]): Map<number, ReplyChange[]> {
    const byMessage = new Map<number, ReplyChange[]>();
    if (messageIds.length === 0) return byMessage;
    const rows = this.#db
      .select()
      .from(replyChanges)
      .where(inArray(replyChanges.messageId, messageIds))
      .orderBy(asc(replyChanges.id))
      .all();
    for (const row of rows) {
      const change = replyChange(row);
      if (!change) continue;
      const list = byMessage.get(row.messageId) ?? [];
      list.push(change);
      byMessage.set(row.messageId, list);
    }
    return byMessage;
  }

  /** A change, with what takes it back, its message, and whether it was undone. */
  change(
    changeId: number,
  ): StoredChange & { messageId: number; undone: boolean } {
    const row = this.#db
      .select()
      .from(replyChanges)
      .where(eq(replyChanges.id, changeId))
      .get();
    if (!row) throw new RpcError('bad_request', 'That change is gone');
    const ref = ConversationRef.safeParse(parsed(row.ref));
    const stored = parsed(row.undo);
    const undo = Undo.safeParse(
      typeof stored === 'object' ? { ...stored, kind: row.kind } : undefined,
    );
    if (!ref.success || !undo.success)
      throw new RpcError('bad_request', 'This change cannot be undone');
    return {
      targetId: ref.data.id,
      undo: undo.data,
      messageId: row.messageId,
      undone: row.undoneAt !== null,
    };
  }

  markUndone(changeId: number): void {
    this.#db
      .update(replyChanges)
      .set({ undoneAt: this.#now().toISOString() })
      .where(eq(replyChanges.id, changeId))
      .run();
  }

  /**
   * Marks a fact a reply suggested as saved or dismissed, and where it was
   * saved (`scope`, in a project). Answers with the suggestion as it was, or undefined when there is none at `index`.
   */
  answerMemory(
    messageId: number,
    index: number,
    status: 'saved' | 'dismissed',
    scope?: MemoryScope,
  ): MemorySuggestion | undefined {
    return this.#db.transaction((tx) => {
      const row = tx
        .select({ memory: conversationMessages.memory })
        .from(conversationMessages)
        .where(eq(conversationMessages.id, messageId))
        .get();
      if (!row) throw new RpcError('bad_request', 'That conversation is gone');
      const list = suggestions(row.memory);
      const found = list[index];
      if (!found) return undefined;
      if (found.status === 'suggested') {
        list[index] = { ...found, status, ...(scope ? { scope } : {}) };
        tx.update(conversationMessages)
          .set({ memory: JSON.stringify(list) })
          .where(eq(conversationMessages.id, messageId))
          .run();
      }
      return found;
    });
  }

  /**
   * Says so in conversation `id` when a reply failed before it could;
   * undefined once the conversation is gone.
   */
  appendFailure(id: string): ConversationMessage | undefined {
    if (!this.find(id)) return undefined;
    return this.append(id, {
      role: 'assistant',
      text: '',
      reads: [],
      changes: [],
      memory: [],
      error: 'Something went wrong while answering. Ask again.',
    });
  }

  /** Stores a message and marks its conversation active now. */
  append(id: string, message: NewMessage): ConversationMessage {
    const at = this.#now().toISOString();
    return this.#db.transaction((tx) => {
      const row = tx
        .insert(conversationMessages)
        .values({
          conversationId: id,
          role: message.role,
          text: message.text,
          reads: JSON.stringify(message.reads),
          tools: message.tools ? JSON.stringify(message.tools) : null,
          memory: JSON.stringify(message.memory),
          error: message.error,
          ai: message.ai ? JSON.stringify(message.ai) : null,
          told: message.told ? JSON.stringify(message.told) : null,
          at,
        })
        .returning({ id: conversationMessages.id })
        .get();
      const attachments = [...(message.attachments ?? [])];
      insertAttachments(tx, row.id, attachments);
      const changes = message.changes.map((change) => {
        const stored = tx
          .insert(replyChanges)
          .values({
            messageId: row.id,
            kind: change.undo.kind,
            ref: JSON.stringify(change.ref),
            summary: change.summary,
            undo: JSON.stringify(change.undo),
          })
          .returning({ id: replyChanges.id })
          .get();
        const { undo, ref, summary } = change;
        return { id: stored.id, kind: undo.kind, ref, summary, undone: false };
      });
      tx.update(conversations)
        .set({ updatedAt: at })
        .where(eq(conversations.id, id))
        .run();
      const ai = message.role === 'assistant' ? (message.ai ?? null) : null;
      return {
        ...message,
        changes,
        attachments,
        ai,
        hidden: false,
        told: message.told ?? null,
        id: row.id,
        at,
      };
    });
  }
}
