import { ConversationRef, type ConversationMessage } from '@ariadne/contracts';
import { asc, desc, eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { conversationMessages, conversations } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';

export type ConversationRow = typeof conversations.$inferSelect;

/** A message before it is stored. */
export type NewMessage = Omit<ConversationMessage, 'id' | 'at'>;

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

/** Stored refs; a row written by a newer build that does not parse shows none. */
function refs(json: string): ConversationRef[] {
  try {
    return Refs.parse(JSON.parse(json));
  } catch {
    return [];
  }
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

  create(id: string, title: string): ConversationRow {
    const now = this.#now().toISOString();
    const row = { id, title, createdAt: now, updatedAt: now };
    this.#db.insert(conversations).values(row).run();
    return row;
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
    return this.#db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, id))
      .orderBy(asc(conversationMessages.id))
      .all()
      .map((row) => ({
        id: row.id,
        role: row.role,
        text: row.text,
        reads: refs(row.reads),
        created: refs(row.created),
        error: row.error,
        at: row.at,
      }));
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
          created: JSON.stringify(message.created),
          error: message.error,
          at,
        })
        .returning({ id: conversationMessages.id })
        .get();
      tx.update(conversations)
        .set({ updatedAt: at })
        .where(eq(conversations.id, id))
        .run();
      return { ...message, id: row.id, at };
    });
  }
}
