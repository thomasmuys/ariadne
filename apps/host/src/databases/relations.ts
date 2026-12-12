import {
  DATABASE_FULL_TEXT,
  MAX_DATABASE_PROPERTIES,
  type Property,
  type PropertyOptions,
  type PropertyValue,
  type RelationInput,
  type RelationTarget,
  type RowValues,
} from '@ariadne/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { pagePropertyValues, properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages, tasks } from '../db/schema.ts';
import { taskTrash } from '../db/task-trash-schema.ts';
import {
  live,
  now,
  PageError,
  requireLive,
  sliced,
  type Tx,
} from '../page-rows.ts';
import { rowsUnder } from './row-pages.ts';
import { sameName } from './row-input.ts';
import { databasesAmong } from './store.ts';

/*
 * Relations (#1139): a relation's value is the ids of the rows, tasks or
 * pages it links. Links to things in the trash are kept, unseen, so a
 * restore brings them back; links to things deleted for good drop out.
 * A two-way relation has a partner on the other database, and every write
 * to one side is mirrored on the other.
 */

type Reader = Pick<WorkspaceDb, 'select'>;
type PropertyRow = typeof properties.$inferSelect;

/** `options` with a relation's partner left out: it links one way. */
export function oneWay(options: PropertyOptions): PropertyOptions {
  const relation = options.relation;
  if (relation?.to !== 'database' || relation.partnerId === undefined) {
    return options;
  }
  return {
    ...options,
    relation: { to: 'database', databaseId: relation.databaseId },
  };
}

function propertyRow(tx: Reader, id: string): PropertyRow | undefined {
  return tx.select().from(properties).where(eq(properties.id, id)).get();
}

/** The database relation's own target, if it links to a database. */
const databaseTarget = (options: PropertyOptions) =>
  options.relation?.to === 'database' ? options.relation : undefined;

/**
 * The other side of two-way relation `property`, while both name each
 * other: a partner deleted or repaired elsewhere makes it one-way.
 */
function partnerOf(tx: Reader, property: Property): Property | undefined {
  const target = databaseTarget(property.options);
  if (property.type !== 'relation' || !target?.partnerId) return undefined;
  const row = propertyRow(tx, target.partnerId);
  const back = row && databaseTarget(row.options);
  if (
    row?.type !== 'relation' ||
    row.databaseId !== target.databaseId ||
    back?.databaseId !== property.databaseId ||
    back.partnerId !== property.id
  ) {
    return undefined;
  }
  return {
    id: row.id,
    databaseId: row.databaseId,
    name: row.name,
    type: row.type,
    options: row.options,
  };
}

function setOptions(tx: Tx, id: string, options: PropertyOptions): void {
  tx.update(properties).set({ options }).where(eq(properties.id, id)).run();
}

/**
 * Makes the other side of `property` one-way, as it is about to go.
 * Answers with that side's database, when there was one.
 */
export function unpair(tx: Tx, property: Property): string | undefined {
  const partner = partnerOf(tx, property);
  if (!partner) return undefined;
  setOptions(tx, partner.id, oneWay(partner.options));
  return partner.databaseId;
}

/**
 * Pairs relation `property`, coming back from a snapshot, with its old
 * partner again, if that one still links one way to this database.
 * Answers with the partner's database, or undefined when it can't pair.
 */
export function repair(tx: Tx, property: Property): string | undefined {
  const target = databaseTarget(property.options);
  if (property.type !== 'relation' || !target?.partnerId) return undefined;
  const row = propertyRow(tx, target.partnerId);
  const back = row && databaseTarget(row.options);
  if (
    row?.type !== 'relation' ||
    row.databaseId !== target.databaseId ||
    back?.databaseId !== property.databaseId ||
    (back.partnerId !== undefined && back.partnerId !== property.id)
  ) {
    return undefined;
  }
  setOptions(tx, row.id, {
    ...row.options,
    relation: { ...back, partnerId: property.id },
  });
  return row.databaseId;
}

/** `base`, or `base 2`… so no property in `taken` has its name. */
function freeName(taken: readonly string[], base: string): string {
  const used = (name: string) => taken.some((t) => sameName(t, name));
  if (!used(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` ${n}`;
    const name = base.slice(0, 100 - suffix.length).trimEnd() + suffix;
    if (!used(name)) return name;
  }
}

/**
 * The options of a new relation `id` on database `databaseId`, adding the
 * other side's property for a two-way relation to a database. Answers with
 * that side's database when it added one.
 */
export function newRelation(
  tx: Tx,
  {
    databaseId,
    id,
    name,
    input,
  }: {
    databaseId: string;
    id: string;
    /** The new relation's own name, which the other side's must not take. */
    name: string;
    input: RelationInput | undefined;
  },
): { options: PropertyOptions; partnerDatabase?: string } {
  if (!input) throw new PageError('Say what the relation links to.');
  if (input.to !== 'database') return { options: { relation: input } };
  const other = input.databaseId;
  requireLive(tx, other);
  if (!databasesAmong(tx, [other]).has(other)) {
    throw new PageError('A relation links to a database, tasks or pages.');
  }
  if (!input.twoWay) {
    return { options: { relation: { to: 'database', databaseId: other } } };
  }
  const theirs = tx
    .select({ name: properties.name })
    .from(properties)
    .where(eq(properties.databaseId, other))
    .all()
    .map((row) => row.name);
  // The new property itself counts on its own database.
  const own = other === databaseId ? [name] : [];
  const count = theirs.length + own.length;
  if (count >= MAX_DATABASE_PROPERTIES) throw new PageError(DATABASE_FULL_TEXT);
  const title = tx
    .select({ title: pages.title })
    .from(pages)
    .where(eq(pages.id, databaseId))
    .get()?.title;
  const partnerId = randomUUID();
  tx.insert(properties)
    .values({
      id: partnerId,
      projectId: null,
      databaseId: other,
      name: freeName([...theirs, ...own], title?.trim() || 'Related'),
      type: 'relation',
      options: { relation: { to: 'database', databaseId, partnerId: id } },
      position: count,
      createdAt: now(),
    })
    .run();
  return {
    options: { relation: { to: 'database', databaseId: other, partnerId } },
    partnerDatabase: other,
  };
}

/** Ids among `ids` of pages in the tree, under `parentId` when given. */
function livePages(tx: Reader, ids: readonly string[], parentId?: string) {
  const found = new Set<string>();
  for (const slice of sliced(ids)) {
    const where = and(
      inArray(pages.id, slice),
      live,
      parentId === undefined ? undefined : rowsUnder(parentId),
    );
    for (const row of tx
      .select({ id: pages.id })
      .from(pages)
      .where(where)
      .all()) {
      found.add(row.id);
    }
  }
  return found;
}

function liveTasks(tx: Reader, ids: readonly string[]): Set<string> {
  const found = new Set<string>();
  for (const slice of sliced(ids)) {
    for (const row of tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(inArray(tasks.id, slice))
      .all()) {
      found.add(row.id);
    }
  }
  return found;
}

/** The ids among `ids` that `target` can link and shows now. */
function shownOf(
  tx: Reader,
  target: RelationTarget,
  ids: readonly string[],
): Set<string> {
  if (ids.length === 0) return new Set();
  switch (target.to) {
    case 'database':
      return livePages(tx, ids, target.databaseId);
    case 'pages':
      return livePages(tx, ids);
    case 'tasks':
      return liveTasks(tx, ids);
  }
}

/**
 * A relation value from an older version of a row, without the links it
 * can't make now (gone, or in the trash), so restoring it never fails.
 */
export function linksToRestore(
  tx: Reader,
  property: Property,
  before: PropertyValue | null | undefined,
  value: PropertyValue | undefined,
): string[] | undefined {
  const target = property.options.relation;
  const had = idsIn(before);
  const wanted = idsIn(value);
  if (!target || wanted.length === 0) return undefined;
  const shown = shownOf(
    tx,
    target,
    wanted.filter((id) => !had.includes(id)),
  );
  const kept = wanted.filter((id) => had.includes(id) || shown.has(id));
  return kept.length > 0 ? kept : undefined;
}

/** The ids among `ids` in the trash: pages or tasks a restore brings back. */
function trashedOf(
  tx: Reader,
  target: RelationTarget,
  ids: readonly string[],
): Set<string> {
  const found = new Set<string>();
  for (const slice of sliced(ids)) {
    const rows =
      target.to === 'tasks'
        ? tx
            .select({ id: sql<string>`j.value` })
            .from(sql`${taskTrash}, json_each(${taskTrash.taskIds}) AS j`)
            .where(sql`j.value IN ${slice}`)
            .all()
        : tx
            .select({ id: pages.id })
            .from(pages)
            .where(
              and(
                inArray(pages.id, slice),
                sql`${pages.trashedAt} IS NOT NULL`,
              ),
            )
            .all();
    for (const row of rows) found.add(row.id);
  }
  return found;
}

/**
 * Leaves out of each row's relation values what they can't show now: rows,
 * tasks and pages in the trash or gone. Changes `rows` in place.
 */
export function showLinks(
  tx: Reader,
  own: readonly Property[],
  rows: readonly { values: RowValues }[],
): void {
  for (const property of own) {
    const target = property.options.relation;
    if (property.type !== 'relation' || !target) continue;
    const ids = new Set<string>();
    for (const row of rows) {
      const value = row.values[property.id];
      if (Array.isArray(value)) for (const id of value) ids.add(id);
    }
    if (ids.size === 0) continue;
    const shown = shownOf(tx, target, [...ids]);
    for (const row of rows) {
      const value = row.values[property.id];
      if (!Array.isArray(value)) continue;
      const kept = value.filter((id) => shown.has(id));
      if (kept.length === value.length) continue;
      if (kept.length === 0) delete row.values[property.id];
      else row.values[property.id] = kept;
    }
  }
}

const idsIn = (value: PropertyValue | null | undefined): string[] =>
  Array.isArray(value) ? value : [];

/** One relation value as written, and as it was before the write. */
export interface LinkWrite {
  rowId: string;
  property: Property;
  before: PropertyValue | null;
  after: PropertyValue | undefined;
}

/** What a target names itself in a refusal: a row of X, a task, a page. */
function targetWords(tx: Reader, target: RelationTarget): string {
  if (target.to === 'tasks') return 'a task';
  if (target.to === 'pages') return 'a page';
  const title = tx
    .select({ title: pages.title })
    .from(pages)
    .where(eq(pages.id, target.databaseId))
    .get()?.title;
  return `a row of ${title?.trim() || 'Untitled'}`;
}

/**
 * Checks and completes relation writes inside their transaction: every
 * new link must be something the relation can link, and links to things in
 * the trash, which the writer couldn't see, stay. Answers with the value
 * to store where it differs from what was written.
 */
export function settleLinks(
  tx: Reader,
  writes: readonly LinkWrite[],
): { rowId: string; property: Property; value: string[] }[] {
  const settled: { rowId: string; property: Property; value: string[] }[] = [];
  for (const write of writes) {
    const target = write.property.options.relation;
    if (!target) throw new PageError(`${write.property.name} links nowhere.`);
    const before = idsIn(write.before);
    const after = idsIn(write.after);
    const added = after.filter((id) => !before.includes(id));
    const shown = shownOf(tx, target, added);
    const wrong = added.find((id) => !shown.has(id));
    if (wrong !== undefined) {
      throw new PageError(
        `${write.property.name} links to ${targetWords(tx, target)}, and ${wrong} is not one.`,
      );
    }
    const dropped = before.filter((id) => !after.includes(id));
    const hidden = trashedOf(tx, target, dropped);
    if (hidden.size > 0) {
      settled.push({
        rowId: write.rowId,
        property: write.property,
        value: [...after, ...dropped.filter((id) => hidden.has(id))],
      });
    }
  }
  return settled;
}

type Edits = Map<string, { add: string[]; drop: string[] }>;

/** Rows linked and unlinked by `writes`, by the partner that mirrors them. */
function editsOf(
  tx: Reader,
  writes: readonly LinkWrite[],
): Map<Property, Edits> {
  const edits = new Map<Property, Edits>();
  const partners = new Map<string, Property | undefined>();
  const note = (
    byRow: Edits,
    id: string,
    change: 'add' | 'drop',
    row: string,
  ) => {
    const edit = byRow.get(id) ?? { add: [], drop: [] };
    edit[change].push(row);
    byRow.set(id, edit);
  };
  for (const { rowId, property, before, after } of writes) {
    if (!partners.has(property.id)) {
      partners.set(property.id, partnerOf(tx, property));
    }
    const partner = partners.get(property.id);
    if (!partner) continue;
    const was = idsIn(before);
    const linked = idsIn(after);
    const byRow: Edits =
      edits.get(partner) ??
      new Map<string, { add: string[]; drop: string[] }>();
    edits.set(partner, byRow);
    for (const id of linked)
      if (!was.includes(id)) note(byRow, id, 'add', rowId);
    for (const id of was)
      if (!linked.includes(id)) note(byRow, id, 'drop', rowId);
  }
  return edits;
}

/**
 * The partner's values that mirror `writes`: each row linked or unlinked
 * on one side gains or loses the writing row on the other. Answers with
 * the partner's new values by property and row (null takes one off).
 */
export function mirrorOf(
  tx: Reader,
  writes: readonly LinkWrite[],
): Map<Property, Map<string, string[] | null>> {
  const mirrored = new Map<Property, Map<string, string[] | null>>();
  for (const [partner, byRow] of editsOf(tx, writes)) {
    // Only rows still kept: one deleted for good has nothing to mirror.
    const rows = [...byRow.keys()];
    const kept = keptPages(tx, rows);
    const stored = storedLinks(tx, partner.id, rows);
    const values = new Map<string, string[] | null>();
    for (const [rowId, { add, drop }] of byRow) {
      if (!kept.has(rowId)) continue;
      const had = stored.get(rowId) ?? [];
      // Sets: one row can hold thousands of links back (#1139).
      const dropped = new Set(drop);
      const held = new Set(had);
      const next = [
        ...had.filter((id) => !dropped.has(id)),
        ...add.filter((id) => !held.has(id)),
      ];
      if (
        next.length === had.length &&
        next.every((id, at) => id === had[at])
      ) {
        continue;
      }
      values.set(rowId, next.length > 0 ? next : null);
    }
    if (values.size > 0) mirrored.set(partner, values);
  }
  return mirrored;
}

/** The pages among `ids` that exist, in the trash or not. */
function keptPages(tx: Reader, ids: readonly string[]): Set<string> {
  const found = new Set<string>();
  for (const slice of sliced(ids)) {
    for (const row of tx
      .select({ id: pages.id })
      .from(pages)
      .where(inArray(pages.id, slice))
      .all()) {
      found.add(row.id);
    }
  }
  return found;
}

/** Relation `propertyId`'s stored ids on rows `rowIds`. */
function storedLinks(
  tx: Reader,
  propertyId: string,
  rowIds: readonly string[],
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const slice of sliced(rowIds)) {
    for (const row of tx
      .select()
      .from(pagePropertyValues)
      .where(
        and(
          eq(pagePropertyValues.propertyId, propertyId),
          inArray(pagePropertyValues.pageId, slice),
        ),
      )
      .all()) {
      found.set(row.pageId, idsIn(row.value));
    }
  }
  return found;
}
