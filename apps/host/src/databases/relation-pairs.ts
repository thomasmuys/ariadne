import {
  DATABASE_FULL_TEXT,
  linkedDatabase,
  MAX_DATABASE_PROPERTIES,
  type Property,
  type PropertyOptions,
  type RelationInput,
  type RelationTarget,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { now, PageError, requireLive, type Tx } from '../page-rows.ts';
import { sameName } from './row-input.ts';
import { databasesAmong } from './store.ts';
import { databaseName, isTaskDatabase } from './task-database.ts';

/*
 * Two-way relations (#1139): a relation to a database's rows, or to a
 * project's tasks (#1166), can have a partner on the other side that shows
 * each link back. This makes, pairs and unpairs them; `relations.ts` keeps
 * their values in step.
 */

type Reader = Pick<WorkspaceDb, 'select'>;
type PropertyRow = typeof properties.$inferSelect;

/**
 * The target that links the rows of database `databaseId`, a database
 * page's or a project's tasks, with `partnerId` as its other side.
 */
function rowsOf(
  tx: Reader,
  databaseId: string,
  partnerId?: string,
): RelationTarget {
  const partner = partnerId === undefined ? {} : { partnerId };
  return isTaskDatabase(tx, databaseId)
    ? { to: 'tasks', projectId: databaseId, ...partner }
    : { to: 'database', databaseId, ...partner };
}

/** `target` with `partnerId` as its other side, or none when undefined. */
function withPartner(
  target: RelationTarget,
  partnerId: string | undefined,
): RelationTarget {
  if (target.to === 'pages') return target;
  const next = { ...target };
  delete next.partnerId;
  return partnerId === undefined ? next : { ...next, partnerId };
}

/** `options` with a relation's partner left out: it links one way. */
export function oneWay(options: PropertyOptions): PropertyOptions {
  const relation = options.relation;
  if (relation?.to === 'pages' || relation?.partnerId === undefined) {
    return options;
  }
  return { ...options, relation: withPartner(relation, undefined) };
}

function propertyRow(tx: Reader, id: string): PropertyRow | undefined {
  return tx.select().from(properties).where(eq(properties.id, id)).get();
}

/** The database a stored property belongs to: a page's or a project's. */
const ownerOf = (row: PropertyRow) => row.databaseId ?? row.projectId;

/**
 * The database a relation links rows of, and its other side: a database
 * page's rows or a project's tasks; undefined for any task or page.
 */
function pairedTarget(options: PropertyOptions) {
  const target = options.relation;
  const databaseId = linkedDatabase(target);
  if (databaseId === undefined || !target || target.to === 'pages') {
    return undefined;
  }
  return { databaseId, partnerId: target.partnerId };
}

/**
 * The property relation `property` names as its other side, while that one
 * is a relation on the database `property` links, linking back to
 * `property`'s database; with its own target and who it pairs with.
 */
function namedPartner(tx: Reader, property: Property) {
  const target = pairedTarget(property.options);
  if (property.type !== 'relation' || !target?.partnerId) return undefined;
  const row = propertyRow(tx, target.partnerId);
  const relation = row?.options.relation;
  const back = row && pairedTarget(row.options);
  if (
    row?.type !== 'relation' ||
    !relation ||
    ownerOf(row) !== target.databaseId ||
    back?.databaseId !== property.databaseId
  ) {
    return undefined;
  }
  const partner: Property = {
    id: row.id,
    databaseId: target.databaseId,
    name: row.name,
    type: row.type,
    options: row.options,
  };
  return { partner, relation, pairedWith: back.partnerId };
}

/**
 * The other side of two-way relation `property`, while both name each
 * other: a partner deleted or repaired elsewhere makes it one-way.
 */
export function partnerOf(
  tx: Reader,
  property: Property,
): Property | undefined {
  const named = namedPartner(tx, property);
  return named?.pairedWith === property.id ? named.partner : undefined;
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
  const named = namedPartner(tx, property);
  if (
    !named ||
    (named.pairedWith !== undefined && named.pairedWith !== property.id)
  ) {
    return undefined;
  }
  const { partner, relation } = named;
  setOptions(tx, partner.id, {
    ...partner.options,
    relation: withPartner(relation, property.id),
  });
  return partner.databaseId;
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
 * The database a new relation links rows of: a database page, or a
 * project whose tasks it links (a database id that names a project counts
 * too). Undefined for any task or any page.
 */
function wantedDatabase(tx: Reader, input: RelationInput): string | undefined {
  if (input.to === 'pages') return undefined;
  if (input.to === 'tasks') {
    if (input.projectId === undefined) return undefined;
    if (!isTaskDatabase(tx, input.projectId)) {
      throw new PageError('That project is gone.');
    }
    return input.projectId;
  }
  const other = input.databaseId;
  if (isTaskDatabase(tx, other)) return other;
  requireLive(tx, other);
  if (!databasesAmong(tx, [other]).has(other)) {
    throw new PageError('A relation links to a database, tasks or pages.');
  }
  return other;
}

/**
 * The options of a new relation `id` on database `databaseId`, adding the
 * other side's property for a two-way relation to a database's rows or a
 * project's tasks. Answers with that side's database when it added one.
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
  const other = wantedDatabase(tx, input);
  const twoWay = input.to !== 'pages' && input.twoWay === true;
  if (other === undefined) {
    if (twoWay) {
      throw new PageError(
        "Only a relation to a database's rows or a project's tasks is two-way.",
      );
    }
    return {
      options: { relation: input.to === 'tasks' ? { to: 'tasks' } : input },
    };
  }
  if (!twoWay) return { options: { relation: rowsOf(tx, other) } };
  const ofProject = isTaskDatabase(tx, other);
  const theirs = tx
    .select({ name: properties.name })
    .from(properties)
    .where(
      ofProject
        ? eq(properties.projectId, other)
        : eq(properties.databaseId, other),
    )
    .all()
    .map((row) => row.name);
  // The new property itself counts on its own database.
  const own = other === databaseId ? [name] : [];
  const count = theirs.length + own.length;
  if (count >= MAX_DATABASE_PROPERTIES) throw new PageError(DATABASE_FULL_TEXT);
  const partnerId = randomUUID();
  tx.insert(properties)
    .values({
      id: partnerId,
      projectId: ofProject ? other : null,
      databaseId: ofProject ? null : other,
      name: freeName([...theirs, ...own], databaseName(tx, databaseId)),
      type: 'relation',
      options: { relation: rowsOf(tx, databaseId, id) },
      position: count,
      createdAt: now(),
    })
    .run();
  return {
    options: { relation: rowsOf(tx, other, partnerId) },
    partnerDatabase: other,
  };
}
