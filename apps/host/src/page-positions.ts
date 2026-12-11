import { placeAt, positionBetween } from '@ariadne/contracts';
import { and, asc, count, desc, eq, lt, max, ne } from 'drizzle-orm';
import { pages } from './db/schema.ts';
import { siblingsWhere, type PageRow, type Tx } from './page-rows.ts';

/*
 * Where a page sits among its siblings. Positions are sort keys with room
 * between them (`positions.ts` in contracts, shared with tasks), so a move
 * writes the moved page alone; only a crowded spot spreads out the pages
 * around it. A trashed page keeps its index among its old siblings instead,
 * since keys shift when siblings spread out.
 */

/** The pages a page is ordered among: a parent's children, or a top level. */
export interface Siblings {
  parentId: string | null;
  projectId: string | null;
}

/**
 * Where a new page goes at the end of `at`. Should the end run out of
 * room, the pages there are spread out first.
 */
export function endPosition(tx: Tx, at: Siblings): number {
  const last = tx
    .select({ value: max(pages.position) })
    .from(pages)
    .where(siblingsWhere(at.parentId, at.projectId))
    .get()?.value;
  return (
    positionBetween(last ?? undefined, undefined) ??
    spread(tx, new Map(), { at, id: undefined, index: Infinity })
  );
}

/** Page `id` going to `index` among the pages of `at` other than itself. */
interface Place {
  at: Siblings;
  id: string;
  index: number;
}

/**
 * A position for page `id` at `index` among the pages of `at` other than
 * itself; past the end means the end. Pages spread out to make room are
 * written and noted in `changed`. Undefined when `current`, the page's
 * position among those same siblings, already sits at that index.
 */
export function positionAt(
  tx: Tx,
  changed: Map<string, PageRow>,
  place: Place,
): number;
export function positionAt(
  tx: Tx,
  changed: Map<string, PageRow>,
  place: Place & { current: number | undefined },
): number | undefined;
export function positionAt(
  tx: Tx,
  changed: Map<string, PageRow>,
  { at, id, index, current }: Place & { current?: number | undefined },
): number | undefined {
  const [before, after] = neighbours(tx, at, id, index);
  const stays =
    current !== undefined &&
    (!before || before.position < current) &&
    (!after || current < after.position);
  if (stays) return undefined;
  return (
    positionBetween(before?.position, after?.position) ??
    spread(tx, changed, { at, id, index })
  );
}

/**
 * How many pages of `at`, other than `id`, sit before `position`; left
 * out, how many there are.
 */
export function indexAt(
  tx: Tx,
  at: Siblings,
  { id, position }: { id?: string; position?: number } = {},
): number {
  const row = tx
    .select({ n: count() })
    .from(pages)
    .where(
      and(
        siblingsWhere(at.parentId, at.projectId),
        id === undefined ? undefined : ne(pages.id, id),
        position === undefined ? undefined : lt(pages.position, position),
      ),
    )
    .get();
  return row?.n ?? 0;
}

/**
 * Makes room at `index` among the pages of `at` other than `id`, moving as
 * few as `placeAt` needs, and returns the position there. A move is no
 * edit, so the pages moved keep their `updatedAt`.
 */
function spread(
  tx: Tx,
  changed: Map<string, PageRow>,
  { at, id, index }: { at: Siblings; id: string | undefined; index: number },
): number {
  const others = tx
    .select()
    .from(pages)
    .where(siblingsWhere(at.parentId, at.projectId))
    .orderBy(asc(pages.position))
    .all()
    .filter((row) => row.id !== id);
  const { position, shifted } = placeAt(others, index);
  for (const row of others) {
    const moved = shifted.get(row.id);
    if (moved === undefined) continue;
    tx.update(pages).set({ position: moved }).where(eq(pages.id, row.id)).run();
    changed.set(row.id, { ...row, position: moved });
  }
  return position;
}

/**
 * The pages just before and just after `index` among the pages of `at`
 * other than `id`; either is missing at an end.
 */
function neighbours(
  tx: Tx,
  at: Siblings,
  id: string,
  index: number,
): [PageRow | undefined, PageRow | undefined] {
  const others = and(
    siblingsWhere(at.parentId, at.projectId),
    ne(pages.id, id),
  );
  const query = () => tx.select().from(pages).where(others);
  if (index <= 0) {
    const [first] = query().orderBy(asc(pages.position)).limit(1).all();
    return [undefined, first];
  }
  const [before, after] = query()
    .orderBy(asc(pages.position))
    .limit(2)
    .offset(Math.min(index, Number.MAX_SAFE_INTEGER) - 1)
    .all();
  if (before) return [before, after];
  // Past the end.
  const [last] = query().orderBy(desc(pages.position)).limit(1).all();
  return [last, undefined];
}
