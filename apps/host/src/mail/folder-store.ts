import {
  FOLDER_ROLE_ORDER,
  MailFolderRole,
  folderKey,
  type MailFolderInfo,
} from '@ariadne/contracts';
import { eq, like, notInArray, sql } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailFolders, mailMessages } from '../db/mail-schema.ts';
import type { ListedFolder } from './imap.ts';
import { replaceRows, updateSeen, type NewMessage } from './store-writes.ts';

/** A stored folder: what the list shows, and what its checks remember. */
export interface StoredFolder extends Omit<
  MailFolderInfo,
  'unread' | 'listed'
> {
  unseen: number;
  uidValidity: string | null;
  keep: number;
}

type FolderRow = typeof mailFolders.$inferSelect;

function toStored(row: FolderRow): StoredFolder {
  return {
    id: row.id,
    key: row.path === 'INBOX' ? 'inbox' : folderKey(row.id),
    path: row.path,
    name: row.name,
    role: MailFolderRole.safeParse(row.role).data ?? null,
    depth: row.depth,
    selectable: row.selectable,
    total: row.total,
    unseen: row.unseen,
    uidValidity: row.uidValidity,
    keep: row.keep,
  };
}

/** Well-known folders first, in `FOLDER_ROLE_ORDER`; then as the server lists them. */
function rank(folder: Pick<StoredFolder, 'role'>): number {
  return folder.role === null
    ? FOLDER_ROLE_ORDER.length
    : FOLDER_ROLE_ORDER.indexOf(folder.role);
}

/**
 * The account's folders and the messages kept of the ones the user
 * browsed, in the workspace database. A browsed folder's messages are
 * kept under `folder:<id>`, apart from the inbox's and from the newest of
 * Sent that conversations read.
 */
export class MailFolderStore {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Every folder, well-known ones first, with what Ariadne keeps of each. */
  list(): MailFolderInfo[] {
    const rows = this.#db
      .select()
      .from(mailFolders)
      .orderBy(mailFolders.position)
      .all()
      .map(toStored);
    const kept = this.#kept();
    return rows
      .map((row, at) => ({ row, at }))
      .sort((a, b) => rank(a.row) - rank(b.row) || a.at - b.at)
      .map(({ row }) => {
        const mine = kept.get(row.key);
        // Read or marked unread in Ariadne since the server counted.
        const unread =
          row.unseen - (mine?.readHere ?? 0) + (mine?.unreadHere ?? 0);
        return {
          id: row.id,
          key: row.key,
          path: row.path,
          name: row.name,
          role: row.role,
          depth: row.depth,
          selectable: row.selectable,
          total: row.total,
          unread: Math.max(0, Math.min(unread, row.total)),
          listed: mine?.listed ?? 0,
        };
      });
  }

  /** How many messages each browsed folder keeps, and how many Ariadne read. */
  #kept(): Map<
    string,
    { listed: number; readHere: number; unreadHere: number }
  > {
    const rows = this.#db
      .select({
        folder: mailMessages.folder,
        listed: sql<number>`count(*)`,
        readHere: sql<number>`sum(${mailMessages.seen} = 1 and ${mailMessages.serverSeen} = 0)`,
        unreadHere: sql<number>`sum(${mailMessages.seen} = 0 and ${mailMessages.serverSeen} = 1)`,
      })
      .from(mailMessages)
      .where(like(mailMessages.folder, 'folder:%'))
      .groupBy(mailMessages.folder)
      .all();
    return new Map(
      rows.map(({ folder, listed, readHere, unreadHere }) => [
        folder,
        { listed, readHere: readHere || 0, unreadHere: unreadHere || 0 },
      ]),
    );
  }

  /** Each folder's name by its key, without counting what is kept. */
  names(): Map<string, string> {
    const rows = this.#db
      .select({ id: mailFolders.id, name: mailFolders.name })
      .from(mailFolders)
      .all();
    return new Map(rows.map((row) => [folderKey(row.id), row.name]));
  }

  find(id: number): StoredFolder | undefined {
    const row = this.#db
      .select()
      .from(mailFolders)
      .where(eq(mailFolders.id, id))
      .get();
    return row && toStored(row);
  }

  /** The folder at `path` on the server, if it is listed. */
  byPath(path: string): StoredFolder | undefined {
    const row = this.#db
      .select()
      .from(mailFolders)
      .where(eq(mailFolders.path, path))
      .get();
    return row && toStored(row);
  }

  /**
   * Keeps the folders the server listed now. A folder that went (deleted
   * or renamed in another app) takes its kept messages along; one still
   * there keeps how much of it is browsed, and its counts when the server
   * gave none.
   */
  replace(listed: readonly ListedFolder[]): void {
    this.#db.transaction((tx) => {
      const paths = listed.map((folder) => folder.path);
      const gone = tx
        .select({ id: mailFolders.id })
        .from(mailFolders)
        .where(paths.length > 0 ? notInArray(mailFolders.path, paths) : sql`1`)
        .all();
      for (const { id } of gone) {
        tx.delete(mailMessages)
          .where(eq(mailMessages.folder, folderKey(id)))
          .run();
        tx.delete(mailFolders).where(eq(mailFolders.id, id)).run();
      }
      listed.forEach((folder, position) => {
        const fields = {
          name: folder.name,
          role: folder.role,
          depth: folder.depth,
          selectable: folder.selectable,
          position,
          ...(folder.total === undefined ? {} : { total: folder.total }),
          ...(folder.unseen === undefined ? {} : { unseen: folder.unseen }),
        };
        tx.insert(mailFolders)
          .values({ path: folder.path, ...fields })
          .onConflictDoUpdate({ target: mailFolders.path, set: fields })
          .run();
      });
    });
  }

  /**
   * Counts a message moved in (`by` 1) or out (`by` -1) of the folder at
   * `path`, unread or not, until the next listing gives the server's own
   * counts.
   */
  count(path: string, by: 1 | -1, unread: boolean): void {
    this.#db
      .update(mailFolders)
      .set({
        total: sql`max(0, ${mailFolders.total} + ${by})`,
        ...(unread
          ? { unseen: sql`max(0, ${mailFolders.unseen} + ${by})` }
          : {}),
      })
      .where(eq(mailFolders.path, path))
      .run();
  }

  /** Keeps the newest `keep` messages of folder `id` from now on. */
  setKeep(id: number, keep: number): void {
    this.#db
      .update(mailFolders)
      .set({ keep })
      .where(eq(mailFolders.id, id))
      .run();
  }

  /**
   * Writes what a check of browsed folder `id` found, as the inbox's
   * check does: a new UIDVALIDITY voids every kept UID, messages no
   * longer kept go, new ones come in, kept ones take the server's read
   * flag where it changed there.
   */
  applySync({
    id,
    uidValidity,
    total,
    remove,
    add,
    seen,
    touched,
  }: {
    id: number;
    uidValidity: string;
    total: number;
    remove: number[];
    add: NewMessage[];
    seen: ReadonlyMap<number, boolean>;
    touched: ReadonlySet<number>;
  }): void {
    const key = folderKey(id);
    this.#db.transaction((tx) => {
      const folder = tx
        .select({ uidValidity: mailFolders.uidValidity })
        .from(mailFolders)
        .where(eq(mailFolders.id, id))
        .get();
      // Gone from the server meanwhile: its messages went with it.
      if (!folder) return;
      const same = folder.uidValidity === uidValidity;
      if (!same)
        tx.delete(mailMessages).where(eq(mailMessages.folder, key)).run();
      replaceRows(tx, key, remove, add);
      if (same && seen.size > 0) updateSeen(tx, key, seen, touched);
      // With every message kept, the flags just read are the count.
      const whole = seen.size + add.length >= total;
      const unseen =
        [...seen.values()].filter((one) => !one).length +
        add.filter((one) => !one.seen).length;
      tx.update(mailFolders)
        .set({ uidValidity, total, ...(whole ? { unseen } : {}) })
        .where(eq(mailFolders.id, id))
        .run();
    });
  }

  /** Forgets every folder and what was kept of them. */
  clear(): void {
    this.#db.transaction((tx) => {
      tx.delete(mailMessages)
        .where(like(mailMessages.folder, 'folder:%'))
        .run();
      tx.delete(mailFolders).run();
    });
  }
}
