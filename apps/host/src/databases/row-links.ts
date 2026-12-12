import { isEmptyValue, type RowAuthor } from '@ariadne/contracts';
import type { Tx } from '../page-rows.ts';
import { mirrorOf, settleLinks, type LinkWrite } from './relations.ts';
import { isTaskDatabase } from './task-database.ts';
import { writeTaskLinks } from './task-values.ts';
import {
  propertiesOf,
  writeRows,
  type RowChange,
  type RowsWritten,
} from './row-values.ts';

/*
 * What a write to rows' relations does besides storing them (#1139): new
 * links are checked, links to things in the trash stay, and the other side
 * of a two-way relation follows, on a database's rows or a project's tasks.
 */

/**
 * Finishes the relation writes among `changes` to rows of `databaseId`,
 * which `written` stored, inside the same transaction. Answers with the
 * rows changed on the other side of two-way relations, by database.
 */
export function writeLinks(
  tx: Tx,
  {
    databaseId,
    changes,
    written,
    author,
  }: {
    databaseId: string;
    changes: readonly RowChange[];
    written: RowsWritten;
    author: RowAuthor;
  },
): Map<string, string[]> {
  const relations = new Map(
    propertiesOf(tx, databaseId)
      .filter((p) => p.type === 'relation')
      .map((p) => [p.id, p]),
  );
  if (relations.size === 0 || written.changed.length === 0) return new Map();
  const given = new Map(changes.map((c) => [c.rowId, c.values]));
  const links: LinkWrite[] = [];
  for (const [rowId, before] of written.before) {
    for (const [id, was] of Object.entries(before)) {
      const property = relations.get(id);
      if (!property) continue;
      const value = given.get(rowId)?.[id];
      links.push({
        rowId,
        property,
        before: was,
        after: value === null || isEmptyValue(value) ? undefined : value,
      });
    }
  }
  return finishLinks(tx, databaseId, links, author);
}

/**
 * Settles `links`, relation values just stored on rows of `databaseId`, and
 * mirrors them to the other side of two-way relations. Answers with the
 * rows changed there, by database.
 */
export function finishLinks(
  tx: Tx,
  databaseId: string,
  links: LinkWrite[],
  author: RowAuthor,
): Map<string, string[]> {
  if (links.length === 0) return new Map();
  for (const fix of settleLinks(tx, links)) {
    // Kept links stay linked on the other side too.
    const link = links.find(
      (l) => l.rowId === fix.rowId && l.property.id === fix.property.id,
    );
    if (link) link.after = fix.value;
    writeRows(
      tx,
      databaseId,
      [{ rowId: fix.rowId, values: { [fix.property.id]: fix.value } }],
      author,
    );
  }
  return mirrorLinks(tx, links, author);
}

/**
 * Mirrors `links`, relation values just stored and settled, to the other
 * side of two-way relations: a database's rows, or a project's tasks
 * (#1166). Answers with the rows or tasks changed there, by database.
 */
export function mirrorLinks(
  tx: Tx,
  links: readonly LinkWrite[],
  author: RowAuthor,
): Map<string, string[]> {
  const changed = new Map<string, string[]>();
  for (const [partner, values] of mirrorOf(tx, links)) {
    const rows = isTaskDatabase(tx, partner.databaseId)
      ? writeTaskLinks(tx, partner.id, values)
      : writeRows(
          tx,
          partner.databaseId,
          [...values].map(([rowId, value]) => ({
            rowId,
            values: { [partner.id]: value },
          })),
          author,
        ).changed;
    changed.set(partner.databaseId, [
      ...(changed.get(partner.databaseId) ?? []),
      ...rows,
    ]);
  }
  return changed;
}
