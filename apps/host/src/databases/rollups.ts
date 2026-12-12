import {
  DayOrTime,
  linkedDatabase,
  PROPERTY_TYPE_NAMES,
  propertyValueText,
  ROLLUP_FUNCTION_NAMES,
  rollupSetUp,
  type DatabaseRow,
  type Property,
  type PropertyOptions,
  type PropertyValue,
  type RelationTarget,
  type RollupInput,
  type RowValues,
} from '@ariadne/contracts';
import {
  canBeRolledUp,
  canRollUp,
  localDay,
  rollUp,
  rollupFunctionsFor,
} from '@ariadne/database';
import { and, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { pages, tasks } from '../db/schema.ts';
import { live, PageError, sliced } from '../page-rows.ts';
import { liveRows } from './live-rows.ts';
import { identityNames } from './people.ts';
import {
  rollupTarget,
  storedProperties,
  storedProperty,
} from './property-reads.ts';
import { taskRowsAmong } from './task-values.ts';

/*
 * Rollups (#1140): each row's rollup is worked out when rows are read, from
 * the rows its relation links as they are now, so it is never stale and
 * never stored. Related rows are read once for all the rows asked for.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

const NOBODY = { createdBy: 'user', editedBy: 'user' } as const;

/** Tasks or live pages among `ids` as rows that have only a title. */
function titled(
  tx: Reader,
  kind: 'tasks' | 'pages',
  ids: readonly string[],
): DatabaseRow[] {
  return sliced(ids).flatMap((slice) => {
    const found =
      kind === 'tasks'
        ? tx
            .select({
              id: tasks.id,
              title: tasks.title,
              createdAt: tasks.createdAt,
              updatedAt: tasks.updatedAt,
            })
            .from(tasks)
            .where(inArray(tasks.id, slice))
            .all()
        : tx
            .select({
              id: pages.id,
              title: pages.title,
              createdAt: pages.createdAt,
              updatedAt: pages.updatedAt,
            })
            .from(pages)
            .where(and(inArray(pages.id, slice), live))
            .all();
    return found.map((row) => ({ ...row, values: {}, ...NOBODY }));
  });
}

/**
 * The rows, tasks or pages among `ids` that `links` reaches, by id: a
 * project's tasks with their values (#1166), any task or page by title.
 */
function relatedRows(
  tx: Reader,
  links: RelationTarget,
  ids: readonly string[],
  read: (databaseId: string) => readonly Property[],
): Map<string, DatabaseRow> {
  const rows =
    links.to === 'database'
      ? liveRows(tx, links.databaseId, ids)
      : links.to === 'tasks' && links.projectId !== undefined
        ? taskRowsAmong(tx, links.projectId, read(links.projectId), ids)
        : titled(tx, links.to, ids);
  return new Map(rows.map((row) => [row.id, row]));
}

/** A date a rollup comes to, as a date value: times read as their day. */
function asValue(value: PropertyValue | undefined): PropertyValue | undefined {
  if (typeof value !== 'object' || Array.isArray(value)) return value;
  return DayOrTime.safeParse(value.start).success
    ? value
    : { start: localDay(value.start) };
}

/**
 * Fills in each row's rollups among `own`, the rows' database's properties,
 * from what their relations link. Relation values must already show only
 * what is live (`showLinks`). A rollup whose relation or property is gone
 * stays empty.
 */
export function showRollups(
  tx: Reader,
  own: readonly Property[],
  rows: readonly { values: RowValues }[],
): void {
  let identities: ReturnType<typeof identityNames> | undefined;
  // Each linked database's properties, read once for all its rollups.
  const stored = new Map<string, readonly Property[]>();
  const read = (id: string) => {
    const known = stored.get(id) ?? storedProperties(tx, id);
    stored.set(id, known);
    return known;
  };
  for (const property of own) {
    const target = rollupTarget(tx, own, property, read);
    if (!target) continue;
    const { relation, links, related, fn } = target;
    const ids = new Set<string>();
    for (const row of rows) {
      const value = row.values[relation.id];
      if (Array.isArray(value)) for (const id of value) ids.add(id);
    }
    const found = relatedRows(tx, links, [...ids], read);
    if (fn === 'show' && related.type === 'person') {
      identities ??= identityNames(tx);
    }
    const named = identities ? { identities } : {};
    const words = (value: PropertyValue) =>
      propertyValueText(related, value, named);
    for (const row of rows) {
      const value = row.values[relation.id];
      const linked = (Array.isArray(value) ? value : []).flatMap((id) => {
        const one = found.get(id);
        return one ? [one] : [];
      });
      const rolled = asValue(rollUp(linked, related, fn, words));
      if (rolled === undefined) delete row.values[property.id];
      else row.values[property.id] = rolled;
    }
  }
}

/**
 * What a rollup set up as `input` stores, on a database whose properties
 * are `own`: refused when the relation isn't one of them, the related rows
 * have no such property, or the function can't read it.
 */
export function rollupOptions(
  tx: Reader,
  own: readonly Property[],
  input: RollupInput | undefined,
): PropertyOptions {
  if (!input) {
    throw new PageError(
      'Say which relation a rollup reads, which property and what it does.',
    );
  }
  const relation = own.find((p) => p.id === input.relationId);
  if (relation?.type !== 'relation') {
    throw new PageError('A rollup reads through a relation of its database.');
  }
  const probe: Property = {
    id: '',
    databaseId: relation.databaseId,
    name: '',
    type: 'rollup',
    options: { rollup: input },
  };
  const target = rollupTarget(tx, own, probe);
  const links = relation.options.relation;
  const linked = linkedDatabase(links);
  const raw =
    linked === undefined
      ? undefined
      : storedProperty(tx, linked, input.propertyId);
  if (raw && !canBeRolledUp(raw)) {
    throw new PageError(
      `A rollup can't read ${raw.name}: it is a ${PROPERTY_TYPE_NAMES[raw.type]}.`,
    );
  }
  if (!target) {
    throw new PageError(
      linked === undefined
        ? `${relation.name} links ${links?.to === 'tasks' ? 'any task' : 'any page'}: a rollup over it reads their title.`
        : `The rows ${relation.name} links have no property ${input.propertyId}.`,
    );
  }
  if (!canRollUp(target.related, input.function)) {
    const can = rollupFunctionsFor(target.related);
    throw new PageError(
      can.length === 0
        ? `A rollup can't read ${target.related.name}: it is a ${PROPERTY_TYPE_NAMES[target.related.type]}.`
        : `${ROLLUP_FUNCTION_NAMES[input.function]} can't sum up ${target.related.name}. Pick ${can.map((f) => ROLLUP_FUNCTION_NAMES[f]).join(', ')}.`,
    );
  }
  return { rollup: rollupSetUp(input) };
}
