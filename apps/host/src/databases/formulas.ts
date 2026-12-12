import type {
  DatabaseRow,
  Property,
  PropertyOptions,
} from '@ariadne/contracts';
import { MAX_FORMULA_LENGTH } from '@ariadne/contracts';
import {
  checkFormula,
  computeFormulas,
  renameInFormula,
} from '@ariadne/database';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { properties } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { pages } from '../db/schema.ts';
import { PageError, sliced, type Tx } from '../page-rows.ts';
import { showRollups } from './rollups.ts';

/*
 * Formula properties in the host (#913): checking a formula's words when
 * it is added or changed, working formulas out when rows are read (after
 * rollups, which they may read), and keeping their words right when a
 * property they read is renamed. The language itself is in
 * `@ariadne/database`, which the app's editor checks with too.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** A number's format, which a formula that gives a number takes too. */
type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

/**
 * What a formula with `expression` stores on a database whose properties
 * are `own` (`self` is the formula's id and name): refused, in plain words,
 * when the words are missing or have a mistake.
 */
export function formulaOptions(
  own: readonly Property[],
  expression: string | undefined,
  self: { id: string; name: string },
  format: NumberOptions = {},
): PropertyOptions {
  if (expression === undefined) {
    throw new PageError('Write the formula, like prop("Price") * 2.');
  }
  const others = own.filter((p) => p.id !== self.id);
  const checked = checkFormula(others, expression, self.id, self.name);
  if ('problem' in checked) throw new PageError(checked.problem);
  return { ...format, formula: { expression } };
}

/** A formula's options as stored: what it comes to is worked out, never kept. */
export function formulaSetUp(options: PropertyOptions): PropertyOptions {
  const set = options.formula;
  return set
    ? { ...options, formula: { expression: set.expression } }
    : options;
}

/**
 * Fills in each row's rollups, then its formulas, among `own`, the rows'
 * database's properties as `propertiesOf` reads them. Relation values
 * must already show only what is live (`showLinks`).
 */
export function showComputed(
  tx: Reader,
  own: readonly Property[],
  rows: readonly DatabaseRow[],
): void {
  showRollups(tx, own, rows);
  if (own.some((p) => p.type === 'formula')) computeFormulas(own, rows);
}

/**
 * Rewrites `prop("from")` as `prop("to")` in the formulas among `own`
 * other than the renamed property itself, so they keep reading it.
 */
export function renameInFormulas(
  tx: Tx,
  own: readonly Property[],
  renamed: { id: string; from: string; to: string },
): void {
  for (const property of own) {
    const set = property.options.formula;
    if (property.type !== 'formula' || !set || property.id === renamed.id) {
      continue;
    }
    const expression = renameInFormula(
      set.expression,
      renamed.from,
      renamed.to,
    );
    if (expression === set.expression) continue;
    if (expression.length > MAX_FORMULA_LENGTH) {
      throw new PageError(
        `The formula of ${property.name} would grow too long with the new name. Choose a shorter name or shorten the formula.`,
      );
    }
    tx.update(properties)
      .set({
        options: formulaSetUp({
          ...property.options,
          formula: { expression },
        }),
      })
      .where(eq(properties.id, property.id))
      .run();
  }
}

/**
 * Rows among pages `ids` of databases that have a formula, by database
 * (null: all of them, when too many pages changed to name): a formula
 * may read a row's title, so a renamed row is read again (#913).
 */
export function formulaRowsAmong(
  tx: Pick<WorkspaceDb, 'select' | 'selectDistinct'>,
  ids: readonly string[] | null,
): Map<string, string[] | null> {
  const found = new Map<string, string[] | null>();
  if (ids?.length === 0) return found;
  const withFormulas = new Set(
    tx
      .selectDistinct({ id: properties.databaseId })
      .from(properties)
      .where(
        and(eq(properties.type, 'formula'), isNotNull(properties.databaseId)),
      )
      .all()
      .flatMap(({ id }) => (id ? [id] : [])),
  );
  if (withFormulas.size === 0) return found;
  if (ids === null) {
    for (const id of withFormulas) found.set(id, null);
    return found;
  }
  for (const slice of sliced(ids)) {
    for (const page of tx
      .select({ id: pages.id, parentId: pages.parentId })
      .from(pages)
      .where(inArray(pages.id, slice))
      .all()) {
      if (!page.parentId || !withFormulas.has(page.parentId)) continue;
      const rows = found.get(page.parentId);
      if (rows) rows.push(page.id);
      else found.set(page.parentId, [page.id]);
    }
  }
  return found;
}
