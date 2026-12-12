import type { RowAuthor } from '@ariadne/contracts';
import { sql } from 'drizzle-orm';
import { pageAuthors } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { sliced } from '../page-rows.ts';

type Writer = Pick<WorkspaceDb, 'insert'>;

/**
 * Notes that `author` changed page `id`; with `created`, that they made it.
 * Call inside the transaction that makes the change.
 */
export function noteAuthor(
  tx: Writer,
  id: string,
  author: RowAuthor,
  created = false,
): void {
  tx.insert(pageAuthors)
    .values({ pageId: id, createdBy: author, editedBy: author })
    .onConflictDoUpdate({
      target: pageAuthors.pageId,
      set: created
        ? { createdBy: author, editedBy: author }
        : { editedBy: author },
    })
    .run();
}

/** Notes that `author` changed pages `ids`, in a statement per slice. */
export function noteAuthors(
  tx: Writer,
  ids: readonly string[],
  author: RowAuthor,
): void {
  for (const slice of sliced(ids)) {
    tx.insert(pageAuthors)
      .values(
        slice.map((pageId) => ({
          pageId,
          createdBy: author,
          editedBy: author,
        })),
      )
      .onConflictDoUpdate({
        target: pageAuthors.pageId,
        set: { editedBy: sql`excluded.edited_by` },
      })
      .run();
  }
}
