import type { RowAuthor } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { pageAuthors } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';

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

/** Who made page `id` and changed it last; yours for pages from before. */
export function authorsOf(
  tx: Pick<WorkspaceDb, 'select'>,
  id: string,
): { createdBy: RowAuthor; editedBy: RowAuthor } {
  const row = tx
    .select()
    .from(pageAuthors)
    .where(eq(pageAuthors.pageId, id))
    .get();
  return {
    createdBy: row?.createdBy ?? 'user',
    editedBy: row?.editedBy ?? 'user',
  };
}
