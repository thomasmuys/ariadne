import { isSetByAriadne, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import * as Y from 'yjs';
import { copyContent } from '../page-edit.ts';
import type { Tx } from '../page-rows.ts';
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
  const doc = copyContent(pages.load(from.id));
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
