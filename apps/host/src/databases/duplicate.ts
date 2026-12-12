import {
  isLinkType,
  isSetByAriadne,
  positionBetween,
  type Page,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { and, asc, eq, gt, inArray, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  databases,
  pagePropertyValues,
  properties,
  views,
} from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages as pageRows } from '../db/schema.ts';
import {
  now,
  PageError,
  requireLive,
  siblingsWhere,
  sliced,
  type PageRow,
  type Tx,
} from '../page-rows.ts';
import type { PageStore } from '../pages.ts';
import type { RowPropertyStore, RowChange } from './properties.ts';
import { oneWay } from './relations.ts';
import { copyBody } from './row-copy.ts';
import { rowsUnder, templatesUnder } from './row-pages.ts';
import { propertiesOf } from './row-values.ts';
import { databasesAmong } from './store.ts';

/*
 * Duplicating a database (#914): a new database right after it with the
 * same text, properties, views and row templates, and its rows too when
 * asked. Everything the copy holds points at the copy: a relation to the
 * database itself links the copy's own rows, a view filters by the copy's
 * properties. A two-way relation to another database copies one way, as
 * duplicating a property does, since the other side already shows the
 * first database.
 */

/** Old ids to new: the database, its properties, templates and rows. */
type IdMap = Map<string, string>;

/**
 * `value` with every id `ids` knows replaced. Ids are UUIDs, so one never
 * matches part of another or of a name.
 */
function remapped<T>(value: T, ids: IdMap): T {
  let json = JSON.stringify(value);
  for (const [from, to] of ids) json = json.replaceAll(from, to);
  return JSON.parse(json) as T;
}

/** Puts page `id` right after page `after` among its siblings. */
function placeAfter(tx: Tx, pages: PageStore, after: PageRow, id: string) {
  const next = tx
    .select({ position: pageRows.position })
    .from(pageRows)
    .where(
      and(
        siblingsWhere(after.parentId, after.projectId),
        gt(pageRows.position, after.position),
      ),
    )
    .orderBy(asc(pageRows.position))
    .get();
  const position = positionBetween(after.position, next?.position);
  if (position !== undefined) {
    tx.update(pageRows).set({ position }).where(eq(pageRows.id, id)).run();
    return;
  }
  const order = tx
    .select({ id: pageRows.id })
    .from(pageRows)
    .where(siblingsWhere(after.parentId, after.projectId))
    .orderBy(asc(pageRows.position))
    .all();
  const at = order.findIndex((row) => row.id === after.id);
  pages.move(id, after.parentId, at + 1, undefined, after.projectId);
}

/** Copies database `from`'s properties onto database `to`, ids from `ids`. */
function copyProperties(tx: Tx, own: readonly Property[], ids: IdMap) {
  const from = own[0]?.databaseId;
  own.forEach((property, position) => {
    const target = property.options.relation;
    const options = remapped(property.options, ids);
    tx.insert(properties)
      .values({
        id: ids.get(property.id) ?? randomUUID(),
        projectId: null,
        databaseId: ids.get(property.databaseId) ?? property.databaseId,
        name: property.name,
        type: property.type,
        // A two-way relation to another database copies one way.
        options:
          target?.to === 'database' && target.databaseId !== from
            ? oneWay(options)
            : options,
        position,
        createdAt: now(),
      })
      .run();
  });
}

/** Copies database `from`'s views onto its copy. */
function copyViews(tx: Tx, from: string, ids: IdMap): void {
  const to = ids.get(from) ?? from;
  for (const view of tx
    .select()
    .from(views)
    .where(eq(views.databaseId, from))
    .orderBy(asc(views.position))
    .all()) {
    tx.insert(views)
      .values({
        ...view,
        id: randomUUID(),
        databaseId: to,
        settings: remapped(view.settings, ids),
        createdAt: now(),
      })
      .run();
  }
}

/**
 * The values people set on `copied` pages, for their copies: by the
 * copy's property ids, links to the database's own pages moved to their
 * copies, and links to its rows left behind dropped.
 */
function copiedValues(
  tx: Tx,
  own: readonly Property[],
  copied: readonly string[],
  ids: IdMap,
): RowChange[] {
  const byId = new Map(own.map((p) => [p.id, p]));
  const from = own[0]?.databaseId;
  const changes = new Map<string, RowChange>();
  for (const slice of sliced(copied)) {
    for (const stored of tx
      .select()
      .from(pagePropertyValues)
      .where(inArray(pagePropertyValues.pageId, slice))
      .all()) {
      const property = byId.get(stored.propertyId);
      const rowId = ids.get(stored.pageId);
      const propertyId = ids.get(stored.propertyId);
      if (!property || !rowId || !propertyId) continue;
      if (isSetByAriadne(property.type)) continue;
      let value: PropertyValue = stored.value;
      const target = property.options.relation;
      if (
        isLinkType(property.type) &&
        target?.to === 'database' &&
        target.databaseId === from &&
        Array.isArray(value)
      ) {
        value = value.flatMap((id) => ids.get(id) ?? []);
        if (value.length === 0) continue;
      }
      const change = changes.get(rowId) ?? { rowId, values: {} };
      change.values[propertyId] = value;
      changes.set(rowId, change);
    }
  }
  return [...changes.values()];
}

/**
 * Copies database `id` right after it: its title with "copy", icon, text,
 * properties, views and row templates, and with `withRows` its rows and
 * their values. All or none. Answers with the copy.
 */
export function duplicateDatabase(
  {
    db,
    pages,
    rows,
  }: { db: WorkspaceDb; pages: PageStore; rows: RowPropertyStore },
  id: string,
  withRows: boolean,
  origin: unknown,
): Page {
  return pages.hold(() =>
    db.transaction((tx) => {
      const source = requireLive(tx, id);
      if (!databasesAmong(tx, [id]).has(id)) {
        throw new PageError('That page is not a database.');
      }
      const title = `${source.title || 'Untitled'} copy`.slice(0, 500);
      const copy = pages.create(
        source.parentId,
        title,
        origin,
        source.projectId,
      );
      placeAfter(tx, pages, source, copy.id);
      copyBody(pages, source, copy.id, origin);
      // Read last: it holds the copy's place and icon.
      const made = pages.setDatabase(copy.id, true, origin);
      const ids: IdMap = new Map([[id, copy.id]]);
      const own = propertiesOf(tx, id);
      for (const property of own) ids.set(property.id, randomUUID());
      copyProperties(tx, own, ids);
      copyViews(tx, id, ids);
      const children = tx
        .select()
        .from(pageRows)
        .where(
          withRows ? or(templatesUnder(id), rowsUnder(id)) : templatesUnder(id),
        )
        .orderBy(asc(pageRows.position))
        .all();
      for (const child of children) {
        const made = pages.create(copy.id, child.title, origin);
        if (child.isTemplate) pages.setTemplate(made.id, true, origin);
        copyBody(pages, child, made.id, origin);
        ids.set(child.id, made.id);
      }
      const defaultId = tx
        .select({ id: databases.defaultTemplateId })
        .from(databases)
        .where(eq(databases.pageId, id))
        .get()?.id;
      tx.update(databases)
        .set({ defaultTemplateId: (defaultId && ids.get(defaultId)) ?? null })
        .where(eq(databases.pageId, copy.id))
        .run();
      const changes = copiedValues(
        tx,
        own,
        children.map((child) => child.id),
        ids,
      );
      // Last, so nothing after it can roll back what it told views.
      if (changes.length > 0) rows.setValues(changes, origin);
      return made;
    }),
  );
}
