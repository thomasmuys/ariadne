import type { ArchivedFile, FileId } from '@ariadne/contracts';
import { StoredFileType } from '@ariadne/contracts';
import { desc, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { files } from '../db/schema.ts';
import { withSecureDelete } from '../db/secure-delete.ts';
import { RpcError } from '../rpc.ts';
import { referencedFiles } from './references.ts';

export interface FileArchiveOptions {
  db: WorkspaceDb;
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
  readonly #backingUp: () => boolean;
  readonly #forgetStalePreviews: () => void;

  constructor(options: FileArchiveOptions) {
    this.#db = options.db;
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
        .filter((row) => !used.has(row.id))
        .map((row) => ({ ...row, type: StoredFileType.parse(row.type) }));
    });
  }

  /**
   * Deletes `ids` for good, unless something refers to them again: the
   * bytes are overwritten with zeros as they are freed, and the file is
   * then compacted so it gives the space back. Returns the ids deleted.
   */
  deleteForever(ids: readonly FileId[]): FileId[] {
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
        const gone = [...wanted].filter((id) => !used.has(id));
        if (gone.length > 0)
          tx.delete(files).where(inArray(files.id, gone)).run();
        return gone;
      }),
    );
    if (deleted.length > 0) compact(sqlite);
    return deleted;
  }
}

/**
 * Rewrites the workspace without its free pages, so the file shrinks, and
 * writes the WAL back into it. A failure (a full disk) only leaves the space
 * unclaimed: the bytes are already zeroed.
 */
function compact(sqlite: WorkspaceDb['$client']): void {
  try {
    sqlite.exec('VACUUM');
  } catch (error) {
    console.warn('[files] could not compact the workspace', error);
  }
  try {
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
  } catch (error) {
    console.warn('[files] could not write the WAL back', error);
  }
}
