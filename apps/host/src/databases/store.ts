import { TRASH_DAYS } from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import { databases } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { purgeHourly, trashCutoff } from '../trash-purge.ts';

type Reader = Pick<WorkspaceDb, 'select'>;
type Writer = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

/** Databases in use, not turned back into pages. */
const inUse = isNull(databases.turnedOffAt);

/** The pages among `ids` (every page if left out) that are databases. */
export function databasesAmong(
  tx: Reader,
  ids?: readonly string[],
): Set<string> {
  const query = tx.select({ id: databases.pageId }).from(databases);
  const rows = (
    ids === undefined
      ? query.where(inUse)
      : query.where(and(inUse, inArray(databases.pageId, [...ids])))
  ).all();
  return new Set(rows.map((row) => row.id));
}

/**
 * Which pages are databases (epic #882). A database's rows are its
 * subpages, so the pages store keeps the tree; this keeps the mark, and
 * through it the database's properties and views. Turning a database back
 * into a page only marks it, so turning it on again within `TRASH_DAYS`
 * brings its properties and views back.
 */
export class DatabaseStore {
  #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Whether page `id` is a database. */
  is(id: string): boolean {
    return databasesAmong(this.#db, [id]).has(id);
  }

  /**
   * Makes page `id` a database or an ordinary page. Returns whether that
   * changed anything. The caller checks the page is live.
   */
  set(tx: Writer, id: string, on: boolean, at: string): boolean {
    const row = tx
      .select()
      .from(databases)
      .where(eq(databases.pageId, id))
      .get();
    const was = row?.turnedOffAt === null;
    if (was === on) return false;
    if (row === undefined) {
      tx.insert(databases).values({ pageId: id, createdAt: at }).run();
    } else {
      tx.update(databases)
        .set({ turnedOffAt: on ? null : at })
        .where(eq(databases.pageId, id))
        .run();
    }
    return true;
  }

  /**
   * Forgets databases turned back into pages more than `days` ago, with
   * their properties and views. Returns their page ids.
   */
  purgeExpired(at = new Date(), days = TRASH_DAYS): string[] {
    return this.#db
      .delete(databases)
      .where(
        and(
          isNotNull(databases.turnedOffAt),
          lt(databases.turnedOffAt, trashCutoff(at, days)),
        ),
      )
      .returning({ id: databases.pageId })
      .all()
      .map((row) => row.id);
  }

  /** Forgets old turned-off databases now and then hourly. Returns a stop. */
  purgeHourly(): () => void {
    return purgeHourly(() => this.purgeExpired(), 'turned-off databases');
  }
}
