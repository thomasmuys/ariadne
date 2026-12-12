import type { MailMoved, MailMoveTarget } from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { MailFolderStore } from './folder-store.ts';
import type { MailSession, MovedMessage } from './imap.ts';
import type { Mail } from './mail.ts';
import { MailStore, type MessageRow, type StoredMessage } from './store.ts';

/** How long a move can be undone. The app offers it for a few seconds. */
export const UNDO_FOR_MS = 10 * 60_000;
/**
 * Moves kept for undo; older ones are forgotten. Enough for Archive them
 * after an unsubscribe (`MAX_ARCHIVED_AT_ONCE` in the app) to undo whole.
 */
const KEPT_MOVES = 200;

/** One message of a moved conversation: where it went, and its old row. */
interface MovedRow extends MovedMessage {
  row: MessageRow;
}

/** A move that can still be taken back: what moved, in which account. */
interface Undoable {
  moved: MovedRow[];
  /** The account it was moved in, so undo never acts on another. */
  account: string;
  at: number;
}

const GONE =
  'That message is no longer there. Press Check now to see what the folder holds.';

/** The moved message is not in the folder any more: undo can't bring it back. */
class MovedAway extends RpcError {}

/**
 * Archive, delete, move to a folder and mark unread: changes to the
 * user's real mailbox, made to a whole conversation's messages in the
 * folder it is listed in, the inbox or a browsed one (the user's own
 * copies stay in Sent). Delete moves to the account's Trash and never
 * erases, and every move can be undone for a while: the messages go back
 * where they were with their triage, drafts and replies as they were.
 */
export class MailMoves {
  readonly #mail: Mail;
  readonly #store: MailStore;
  readonly #folders: MailFolderStore;
  readonly #now: () => number;
  /** By the id the move was asked with, newest last. */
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
    this.#folders = new MailFolderStore(db);
    this.#mail = mail;
    this.#now = now;
  }

  /**
   * Moves the messages of `id`'s conversation in its folder to the
   * account's archive, its Trash or another folder. When the server
   * refuses one after others moved, the ones that moved stay moved and
   * can be undone; the rest stay listed.
   */
  move(id: number, to: MailMoveTarget): Promise<MailMoved> {
    return this.#mail.act(async (session, current) => {
      const rows = this.#home(id);
      const folder = await this.#target(session, to);
      const places = rows.map((row) => this.#store.where(row));
      const from = places[0]?.box;
      if (from === undefined) throw new RpcError('bad_request', GONE);
      if (from === folder)
        throw new RpcError(
          'bad_request',
          `It is in ${this.#named(folder)} already.`,
        );
      const moved: MovedRow[] = [];
      let left = 0;
      for (const [index, row] of rows.entries()) {
        try {
          const at = places[index];
          if (!at) throw new RpcError('bad_request', GONE);
          const went = await session.move(at, folder, { seen: row.seen });
          const taken = current() ? this.#store.take(row.id) : undefined;
          if (taken)
            moved.push({
              from: at.box,
              folder,
              ...went,
              messageId: row.messageId,
              row: taken,
            });
        } catch (error) {
          if (moved.length === 0) throw error;
          console.warn('[mail] moved part of a conversation', error);
          left = rows.length - index;
          break;
        }
      }
      for (const one of moved) this.#counted(one, 1);
      this.#mail.notify();
      // Each is found again by its UID there, else by its Message-ID.
      const undoable =
        moved.length > 0 &&
        moved.every((one) => one.uid !== undefined || one.messageId !== null);
      if (undoable) this.#keep(id, { moved, account: this.#account() });
      // Mail moved into the inbox shows once the next check lists it.
      if (folder === 'INBOX') void this.#mail.sync();
      return {
        folder: this.#named(folder),
        undoable,
        moved: Math.max(moved.length, 1),
        left,
      };
    });
  }

  /**
   * Puts a moved conversation back in the inbox, as it was in the list.
   * Its id there, or null until the next check lists it. Messages the
   * server would not move back stay for another try.
   */
  async undo(id: number): Promise<{ id: number | null }> {
    this.#forgetOld();
    const undoable = this.#undoable.get(id);
    if (undoable?.account !== this.#account())
      throw new RpcError('bad_request', 'That move can no longer be undone.');
    // A second press while the first runs finds nothing to undo.
    this.#undoable.delete(id);
    let outcome: MovedBack;
    try {
      outcome = await this.#mail.act((session, current) =>
        moveBack(undoable.moved, { session, current, store: this.#store }),
      );
    } catch (error) {
      this.#undoable.set(id, undoable);
      throw error;
    }
    const { back, left, away, unlisted } = outcome;
    for (const one of undoable.moved)
      if (!left.includes(one)) this.#counted(one, -1);
    if (left.length > 0) this.#keep(id, { ...undoable, moved: left });
    this.#mail.notify();
    if (away === undoable.moved.length)
      throw new MovedAway(
        'bad_request',
        `The message is no longer in ${this.#named(undoable.moved[0]?.folder ?? '')}.`,
      );
    if (left.length === undoable.moved.length)
      throw new RpcError(
        'bad_request',
        'The mail server did not move it back.',
      );
    // Without their new UIDs the next check lists them again.
    if (unlisted > 0) void this.#mail.sync();
    const first = back[0];
    return {
      id:
        first === undefined
          ? null
          : (this.#store.conversation(first)?.key ?? null),
    };
  }

  /** A folder's name as listed, else the last part of its path. */
  #named(path: string): string {
    return this.#folders.byPath(path)?.name ?? folderName(path);
  }

  /** Moves the folders' counts along with a message, or back with -1. */
  #counted({ from, folder, row }: MovedRow, way: 1 | -1): void {
    this.#folders.count(from, -way as 1 | -1, !(row.serverSeen ?? row.seen));
    this.#folders.count(folder, way, !row.seen);
  }

  /**
   * Marks the messages of `id`'s conversation in its folder unread here
   * and on the server.
   */
  markUnread(id: number): Promise<void> {
    return this.#mail.act(async (session, current) => {
      try {
        for (const row of this.#home(id)) {
          const at = this.#store.where(row);
          if (!at) throw new RpcError('bad_request', GONE);
          await session.markUnseen(at);
          if (current()) this.#store.markUnseen(row.id);
        }
      } finally {
        // Those marked before a refusal show unread in every window too.
        this.#mail.notify();
      }
    });
  }

  /**
   * The messages of `id`'s conversation in the folder it is listed in,
   * or why there are none.
   */
  #home(id: number): StoredMessage[] {
    const found = this.#store.conversation(id);
    const rows =
      found?.messages.filter((message) => message.folder === found.home) ?? [];
    if (rows.length === 0) throw new RpcError('bad_request', GONE);
    return rows;
  }

  /** The path of the folder a move goes to, or why it can't go there. */
  async #target(session: MailSession, to: MailMoveTarget): Promise<string> {
    if (typeof to === 'object') {
      const folder = this.#folders.find(to.folder);
      if (!folder?.selectable)
        throw new RpcError(
          'bad_request',
          'That folder is no longer on the mail server.',
        );
      return folder.path;
    }
    const folder = await session.folder(to);
    if (folder === undefined)
      throw new RpcError(
        'bad_request',
        'This account has no Trash folder, so Ariadne leaves the message where it is.',
      );
    return folder;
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

/** What moving a conversation back did. */
interface MovedBack {
  /** Ids of the rows put back in the list. */
  back: number[];
  /** Messages the server refused to move back. */
  left: MovedRow[];
  /** Messages no longer in the folder they went to. */
  away: number;
  /** Messages back in the inbox under a UID the server didn't say. */
  unlisted: number;
}

/** Moves each message back to the inbox and puts its old row back. */
async function moveBack(
  moved: readonly MovedRow[],
  {
    session,
    current,
    store,
  }: { session: MailSession; current: () => boolean; store: MailStore },
): Promise<MovedBack> {
  const outcome: MovedBack = { back: [], left: [], away: 0, unlisted: 0 };
  for (const one of moved) {
    let found: { uid: number | undefined } | null;
    try {
      found = await session.moveBack(one);
    } catch (error) {
      console.warn('[mail] could not move a message back', error);
      outcome.left.push(one);
      continue;
    }
    if (!found) outcome.away += 1;
    else if (found.uid === undefined || !current()) outcome.unlisted += 1;
    else {
      store.putBack(one.row, found.uid);
      outcome.back.push(one.row.id);
    }
  }
  return outcome;
}

/** A folder's own name, without the folders around it (`[Gmail]/Trash`). */
function folderName(path: string): string {
  const parts = path.split(/[/.]/);
  return parts.at(-1) || path;
}
