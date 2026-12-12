import {
  isSetByAriadne,
  propertyValueProblem,
  type Property,
  type RowValues,
} from '@ariadne/contracts';
import { and, eq } from 'drizzle-orm';
import { pagePropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pageVersions } from '../db/schema.ts';
import { authorOf } from '../origins.ts';
import { PageError, type Tx } from '../page-rows.ts';
import { linksToRestore, type LinkWrite } from './relations.ts';
import { finishLinks } from './row-links.ts';
import { databaseOf, propertiesOf, writeValue } from './row-values.ts';

/*
 * A row page's values in its history (#935). Each page version keeps the
 * values people set beside the Yjs state, so History shows them and a
 * restore puts them back. Ariadne's own values (times, authors, the ID) are
 * not kept: they say what happened, so a restore leaves them as they are.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** The properties of `databaseId` whose values a version keeps. */
const versioned = (tx: Reader, databaseId: string): Property[] =>
  propertiesOf(tx, databaseId).filter((p) => !isSetByAriadne(p.type));

/** Values in one order, so two sets of the same values store alike. */
function sorted(values: RowValues): RowValues {
  return Object.fromEntries(
    Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** Whether two kept sets of values are the same, none counting as none. */
export const sameRowValues = (
  a: RowValues | null | undefined,
  b: RowValues | null | undefined,
): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The values to keep in a version of page `id`; null when it is no row. */
export function rowVersionValues(tx: Reader, id: string): RowValues | null {
  const databaseId = databaseOf(tx, id);
  if (databaseId === undefined) return null;
  const kept = new Set(versioned(tx, databaseId).map((p) => p.id));
  const values: RowValues = {};
  for (const row of tx
    .select()
    .from(pagePropertyValues)
    .where(eq(pagePropertyValues.pageId, id))
    .all()) {
    if (kept.has(row.propertyId)) values[row.propertyId] = row.value;
  }
  return sorted(values);
}

/**
 * Puts a version's `values` back on row `id`, inside the restore's
 * transaction: each property still in its database takes the version's
 * value, or none when the version had none. A value the property can't hold
 * any more (its option deleted since) leaves the row's own, and a relation
 * leaves out links it can't make now; the other side of a two-way relation
 * follows. Answers with the databases whose rows changed, and those rows,
 * so their views hear of it.
 */
export function restoreRowValues(
  tx: Tx,
  id: string,
  values: RowValues,
  origin: unknown,
): Map<string, string[]> {
  const changed = new Map<string, string[]>();
  const databaseId = databaseOf(tx, id);
  if (databaseId === undefined) return changed;
  const now = rowVersionValues(tx, id) ?? {};
  const links: LinkWrite[] = [];
  let wrote = false;
  for (const property of versioned(tx, databaseId)) {
    let value = values[property.id];
    if (property.type === 'relation') {
      value = linksToRestore(tx, property, now[property.id], value);
    }
    if (value !== undefined && propertyValueProblem(property, value)) continue;
    if (!writeValue(tx, id, property, value ?? null)) continue;
    wrote = true;
    if (property.type === 'relation') {
      links.push({
        rowId: id,
        property,
        before: now[property.id] ?? null,
        after: value,
      });
    }
  }
  if (wrote) changed.set(databaseId, [id]);
  for (const [other, rows] of finishLinks(
    tx,
    databaseId,
    links,
    authorOf(origin),
  )) {
    changed.set(other, [...(changed.get(other) ?? []), ...rows]);
  }
  return changed;
}

/**
 * Version `versionId` of row `id` beside the row now, for History; null
 * when the page is no row now or the version kept no values.
 */
export function rowVersion(
  db: WorkspaceDb,
  id: string,
  versionId: number,
): { properties: Property[]; values: RowValues; now: RowValues } | null {
  return db.transaction((tx) => {
    const version = tx
      .select({ properties: pageVersions.properties })
      .from(pageVersions)
      .where(and(eq(pageVersions.pageId, id), eq(pageVersions.id, versionId)))
      .get();
    if (!version) throw new PageError('Version not found');
    const databaseId = databaseOf(tx, id);
    const now = rowVersionValues(tx, id);
    if (databaseId === undefined || now === null || !version.properties) {
      return null;
    }
    return {
      properties: versioned(tx, databaseId),
      values: version.properties,
      now,
    };
  });
}
