import type { ArchivedFile, FileId } from '@ariadne/contracts';
import { StoredFileType } from '@ariadne/contracts';
import { desc, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { files } from '../db/schema.ts';
import { withSecureDelete } from '../db/secure-delete.ts';
import { RpcError } from '../rpc.ts';
import { referencedFiles } from './references.ts';
import type { FileStore } from './store.ts';

/**
 * How long a file whose bytes were just stored again stays out of the
 * archive: pasting the same picture once more gives back its old, maybe
 * archived, id, and the page edit that uses it may still be on its way.
 */
export const JUST_STORED_MS = 10 * 60_000;

export interface FileArchiveOptions {
  db: WorkspaceDb;
  files: Pick<FileStore, 'storedWithin'>;
  /** Whether a backup is being taken or a restore prepared just now. */
  backingUp: () => boolean;
  /** Drops cached link previews nobody asked for in a while. */
  forgetStalePreviews: () => void;
}

/**
 * The File archive: stored files nothing in the workspace refers to any
 * more, kept until the user deletes them for good. Nothing is deleted on its
 * own: a file removed from every page only shows up here. What counts as a
 * reference is in `references.ts`.
 */
export class FileArchive {
  readonly #db: WorkspaceDb;
  readonly #files: FileArchiveOptions['files'];
  readonly #backingUp: () => boolean;
  readonly #forgetStalePreviews: () => void;

  constructor(options: FileArchiveOptions) {
    this.#db = options.db;
    this.#files = options.files;
    this.#backingUp = options.backingUp;
    this.#forgetStalePreviews = options.forgetStalePreviews;
  }

  /** The files nothing refers to, most recently added first. */
  list(): ArchivedFile[] {
    // A cached preview is the only thing using some link cards' images.
    this.#forgetStalePreviews();
    return this.#db.transaction((tx) => {
      const rows = tx
        .select({
          id: files.id,
          type: files.type,
          size: files.size,
          addedAt: files.createdAt,
        })
        .from(files)
        .orderBy(desc(files.createdAt), desc(files.id))
        .all();
      const used = referencedFiles(
        this.#db.$client,
        new Set(rows.map((row) => row.id)),
      );
      return rows
        .filter((row) => !used.has(row.id) && !this.#justStored(row.id))
        .map((row) => ({ ...row, type: StoredFileType.parse(row.type) }));
    });
  }

  /**
   * Deletes `ids` for good, unless something refers to them again or one
   * was just stored: the bytes are overwritten with zeros as they are
   * freed, and the file is then compacted so it gives the space back.
   * Returns the ids deleted, and whether the space was given back.
   */
  deleteForever(ids: readonly FileId[]): {
    deleted: FileId[];
    compacted: boolean;
  } {
    if (this.#backingUp()) {
      throw new RpcError(
        'bad_request',
        'A backup is running. Delete the files once it has finished.',
      );
    }
    const sqlite = this.#db.$client;
    const deleted = withSecureDelete(sqlite, () =>
      this.#db.transaction((tx) => {
        const wanted = new Set(
          tx
            .select({ id: files.id })
            .from(files)
            .where(inArray(files.id, [...ids]))
            .all()
            .map((row) => row.id),
        );
        // Checked again here, in the same transaction as the delete: a page
        // may have taken a file back since the archive was listed.
        const used = referencedFiles(sqlite, wanted);
        const gone = [...wanted].filter(
          (id) => !used.has(id) && !this.#justStored(id),
        );
        if (gone.length > 0)
          tx.delete(files).where(inArray(files.id, gone)).run();
        return gone;
      }),
    );
    const compacted = deleted.length > 0 ? compact(sqlite) : true;
    return { deleted, compacted };
  }

  #justStored(id: string): boolean {
    return this.#files.storedWithin(id, JUST_STORED_MS);
  }
}

/**
 * Rewrites the workspace without its free pages, so the file shrinks, and
 * writes the WAL back into it. Says whether it could: a failure (a full disk)
 * only leaves the space unclaimed, since the bytes are already zeroed.
 */
function compact(sqlite: WorkspaceDb['$client']): boolean {
  let compacted = true;
  try {
    sqlite.exec('VACUUM');
  } catch (error) {
    compacted = false;
    console.warn('[files] could not compact the workspace', error);
  }
  try {
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
  } catch (error) {
    console.warn('[files] could not write the WAL back', error);
  }
  return compacted;
}
