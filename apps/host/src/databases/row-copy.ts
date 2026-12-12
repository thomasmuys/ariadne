import { isSetByAriadne, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { eq, sql } from 'drizzle-orm';
import * as Y from 'yjs';
import { pageDocs } from '../db/schema.ts';
import { EMPTY_PAGE } from '../page-create.ts';
import { copyContent } from '../page-edit.ts';
import { PageError, type PageRow, type Tx } from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import type { RowChange } from './row-values.ts';
import { propertiesOf, readRowsOf } from './row-values.ts';

/*
 * Copying a row or template onto a new page (#998, #914): its icon, its
 * text and the values people set. An ID gets the copy's own number when
 * it is first read; times, authors, rollups and formulas are the copy's.
 */

/**
 * Copies page `from`'s icon and text onto page `to`, inside the caller's
 * transaction.
 */
export function copyBody(
  pages: PageStore,
  from: { id: string; icon: string },
  to: string,
  origin: unknown,
): void {
  if (from.icon) pages.setIcon(to, from.icon, origin);
  copyText(pages, pages.load(from.id), to, origin);
}

/** Copy live rows and templates in order, reading only one body at a time. */
export function copyRowPages(
  { tx, pages }: { tx: Tx; pages: PageStore },
  databaseId: string,
  originals: readonly PageRow[],
  origin: unknown,
): string[] {
  const ids = pages.createChildren(databaseId, originals, origin);
  const read = tx
    .select({ state: pageDocs.state })
    .from(pageDocs)
    .where(eq(pageDocs.pageId, sql.placeholder('id')))
    .prepare();
  originals.forEach(({ id }, at) => {
    const doc = read.get({ id });
    if (!doc) throw new PageError('Page not found');
    // Most rows have only values. Their copies already have an empty body.
    if (!doc.state.equals(EMPTY_PAGE))
      copyText(pages, doc.state, ids[at]!, origin);
  });
  return ids;
}

function copyText(
  pages: PageStore,
  state: Uint8Array,
  to: string,
  origin: unknown,
) {
  const doc = copyContent(state);
  try {
    if (doc.getXmlFragment(PAGE_CONTENT_FIELD).length > 0) {
      pages.applyUpdate(to, Y.encodeStateAsUpdate(doc), origin);
    }
  } finally {
    doc.destroy();
  }
}

/**
 * The changes that give pages `to` the values people set on pages `from`
 * of database `databaseId`, pair by pair; copies of pages with none are
 * left out.
 */
export function copiedValues(
  tx: Tx,
  databaseId: string,
  from: readonly string[],
  to: readonly string[],
): RowChange[] {
  const copied = propertiesOf(tx, databaseId).filter(
    (p) => !isSetByAriadne(p.type),
  );
  const read = readRowsOf(tx, databaseId, from);
  return to
    .map((rowId, at) => {
      const values = read[at]?.values ?? {};
      return {
        rowId,
        values: Object.fromEntries(
          copied.flatMap((p) => {
            const value = values[p.id];
            return value === undefined ? [] : [[p.id, value]];
          }),
        ),
      };
    })
    .filter((change) => Object.keys(change.values).length > 0);
}
