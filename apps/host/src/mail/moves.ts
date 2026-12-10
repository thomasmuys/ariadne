import type { MailMoved } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import type { MailFolderKind, MovedMessage } from './imap.ts';
import type { Mail } from './mail.ts';
import { MailStore, type MessageRow } from './store.ts';

/** How long a move can be undone. The app offers it for a few seconds. */
export const UNDO_FOR_MS = 10 * 60_000;
/** Moves kept for undo; older ones are forgotten. */
const KEPT_MOVES = 20;

/** A move that can still be taken back: where it went, and its old row. */
interface Undoable extends MovedMessage {
  row: MessageRow;
  /** The account it was moved in, so undo never acts on another. */
  account: string;
  at: number;
}

const GONE = 'That message is no longer in the inbox.';

/** The moved message is not in the folder any more: undo can't bring it back. */
class MovedAway extends RpcError {}

/**
 * Archive, delete and mark unread: changes to the user's real mailbox.
 * Delete moves to the account's Trash and never erases, and both moves can
 * be undone for a while: the message goes back to the inbox with its
 * triage, draft and reply as they were.
 */
export class MailMoves {
  readonly #mail: Mail;
  readonly #store: MailStore;
  readonly #now: () => number;
  /** By the message's id in the list, newest last. */
  readonly #undoable = new Map<number, Undoable>();

  constructor({
    db,
    mail,
    now = Date.now,
  }: {
    db: WorkspaceDb;
    mail: Mail;
    now?: () => number;
  }) {
    this.#store = new MailStore(db);
    this.#mail = mail;
    this.#now = now;
  }

  /** Moves a message to the account's archive or Trash. */
  move(id: number, kind: MailFolderKind): Promise<MailMoved> {
    return this.#mail.act(async (session, current) => {
      const row = this.#store.find(id);
      if (!row) throw new RpcError('bad_request', GONE);
      const folder = await session.folder(kind);
      if (folder === undefined)
        throw new RpcError(
          'bad_request',
          'This account has no Trash folder, so Ariadne leaves the message where it is.',
        );
      const { uid, uidValidity } = await session.move(row.uid, folder, {
        seen: row.seen,
        inboxUidValidity: this.#store.account()?.uidValidity ?? null,
      });
      const taken = current() ? this.#store.take(id) : undefined;
      this.#mail.notify();
      // Found again by its UID there, else by its Message-ID.
      const undoable =
        taken !== undefined && (uid !== undefined || row.messageId !== null);
      if (taken && undoable)
        this.#keep(id, {
          folder,
          uid,
          uidValidity,
          messageId: row.messageId,
          row: taken,
          account: this.#account(),
        });
      return { folder: folderName(folder), undoable };
    });
  }

  /** Puts a moved message back in the inbox, as it was in the list. */
  async undo(id: number): Promise<{ id: number | null }> {
    this.#forgetOld();
    const moved = this.#undoable.get(id);
    if (moved?.account !== this.#account())
      throw new RpcError('bad_request', 'That move can no longer be undone.');
    // A second press while the first runs finds nothing to undo.
    this.#undoable.delete(id);
    try {
      const back = await this.#mail.act(async (session, current) => {
        const found = await session.moveBack(moved);
        if (!found)
          throw new MovedAway(
            'bad_request',
            `The message is no longer in ${folderName(moved.folder)}.`,
          );
        if (found.uid === undefined || !current()) return null;
        this.#store.putBack(moved.row, found.uid);
        return moved.row.id;
      });
      this.#mail.notify();
      // Without its new UID the next check lists it again.
      if (back === null) void this.#mail.sync();
      return { id: back };
    } catch (error) {
      // The move stands; keep it for another try unless the message is gone.
      if (!(error instanceof MovedAway)) this.#undoable.set(id, moved);
      throw error;
    }
  }

  /** Marks a message unread here and on the server. */
  markUnread(id: number): Promise<void> {
    return this.#mail.act(async (session, current) => {
      const row = this.#store.find(id);
      if (!row) throw new RpcError('bad_request', GONE);
      await session.markUnseen(row.uid);
      if (!current()) return;
      this.#store.markUnseen(id);
      this.#mail.notify();
    });
  }

  /** Which account is connected: its server and user name. */
  #account(): string {
    const account = this.#store.account();
    return account ? `${account.host}:${account.port}:${account.user}` : '';
  }

  #keep(id: number, move: Omit<Undoable, 'at'>): void {
    this.#forgetOld();
    this.#undoable.delete(id);
    this.#undoable.set(id, { ...move, at: this.#now() });
    while (this.#undoable.size > KEPT_MOVES) {
      const oldest = this.#undoable.keys().next();
      if (!oldest.done) this.#undoable.delete(oldest.value);
    }
  }

  #forgetOld(): void {
    const since = this.#now() - UNDO_FOR_MS;
    for (const [id, move] of this.#undoable)
      if (move.at < since) this.#undoable.delete(id);
  }
}

/** A folder's own name, without the folders around it (`[Gmail]/Trash`). */
function folderName(path: string): string {
  const parts = path.split(/[/.]/);
  return parts.at(-1) || path;
}
