import {
  MAX_MAIL_DRAFTS,
  type MailDraft,
  type MailDraftFields,
} from '@ariadne/contracts';
import { count, desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { mailDrafts } from '../db/mail-schema.ts';
import { RpcError } from '../rpc.ts';

type DraftRow = typeof mailDrafts.$inferSelect;

const toDraft = (row: DraftRow): MailDraft => ({
  id: row.id,
  to: row.to,
  cc: row.cc,
  bcc: row.bcc,
  subject: row.subject,
  text: row.text,
  writtenBy: row.writtenBy,
  updatedAt: row.updatedAt,
});

/**
 * New mail not yet sent, kept in the workspace so nothing typed is lost
 * and agents can leave a mail for the user to read and send. Nothing here
 * sends: `MailOutbox.sendNew` does, on the user's press, and deletes the
 * draft it came from.
 */
export class MailDrafts {
  readonly #db: WorkspaceDb;
  readonly #changed: () => void;
  readonly #now: () => Date;

  constructor({
    db,
    changed,
    now = () => new Date(),
  }: {
    db: WorkspaceDb;
    /** Tells clients the drafts changed. */
    changed: () => void;
    now?: () => Date;
  }) {
    this.#db = db;
    this.#changed = changed;
    this.#now = now;
  }

  /** Every draft, newest first. */
  list(): MailDraft[] {
    return this.#db
      .select()
      .from(mailDrafts)
      .orderBy(desc(mailDrafts.updatedAt), desc(mailDrafts.id))
      .all()
      .map(toDraft);
  }

  find(id: string): MailDraft | undefined {
    const row = this.#db
      .select()
      .from(mailDrafts)
      .where(eq(mailDrafts.id, id))
      .get();
    return row && toDraft(row);
  }

  /**
   * Keeps a new draft, or the fields of draft `id`. A draft keeps who
   * wrote it first, so one an agent wrote stays marked after the user
   * edits it. One thrown away meanwhile (in another window, or by undo in
   * the assistant) is kept again: the user is still writing it.
   */
  save(
    fields: MailDraftFields,
    {
      id,
      writtenBy = null,
    }: { id?: string | undefined; writtenBy?: string | null } = {},
  ): MailDraft {
    const updatedAt = this.#now().toISOString();
    const saved = this.#db.transaction((tx) => {
      if (id !== undefined) {
        const row = tx
          .update(mailDrafts)
          .set({ ...fields, updatedAt })
          .where(eq(mailDrafts.id, id))
          .returning()
          .all()[0];
        if (row) return toDraft(row);
      }
      const kept = tx.select({ n: count() }).from(mailDrafts).get()?.n ?? 0;
      if (kept >= MAX_MAIL_DRAFTS)
        throw new RpcError(
          'bad_request',
          `Ariadne keeps at most ${MAX_MAIL_DRAFTS} drafts. Send or discard some first.`,
        );
      const row = { id: id ?? randomUUID(), ...fields, writtenBy, updatedAt };
      tx.insert(mailDrafts).values(row).run();
      return toDraft(row);
    });
    this.#changed();
    return saved;
  }

  /** Throws draft `id` away; true when it was there. */
  delete(id: string): boolean {
    const gone =
      this.#db.delete(mailDrafts).where(eq(mailDrafts.id, id)).run().changes >
      0;
    if (gone) this.#changed();
    return gone;
  }
}
