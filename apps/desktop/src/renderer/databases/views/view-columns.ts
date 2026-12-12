import { orderedProperties } from '@ariadne/database';
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  TITLE_FIELD,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';

/*
 * A view's columns (#997), as pure rules: which properties it shows and in
 * what order, and how a move, a hide or a new width changes its settings.
 * The title always comes first and always shows.
 */

/**
 * Settings with column `id` moved to place `to` among the shown columns
 * (0 is just after the title). Hidden columns keep their places.
 */
export function withColumnAt<
  S extends Pick<DatabaseViewSettings, 'order' | 'hidden'>,
>(settings: S, properties: readonly Property[], id: string, to: number): S {
  const all = orderedProperties(properties, settings).map((p) => p.id);
  const hidden = new Set(settings.hidden);
  const shown = all.filter((p) => !hidden.has(p));
  const from = shown.indexOf(id);
  if (from < 0) return settings;
  const target = Math.max(0, Math.min(to, shown.length - 1));
  if (target === from) return settings;
  const moved = shown.filter((p) => p !== id);
  moved.splice(target, 0, id);
  // Hidden columns stay where they were among the rest.
  let next = 0;
  const order = all.map((p) => (hidden.has(p) ? p : (moved[next++] ?? p)));
  return { ...settings, order };
}

/** Settings with column `id` shown or hidden. */
export function withHidden<S extends Pick<DatabaseViewSettings, 'hidden'>>(
  settings: S,
  id: string,
  hide: boolean,
): S {
  if (id === TITLE_FIELD) return settings;
  const hidden = settings.hidden.filter((h) => h !== id);
  return { ...settings, hidden: hide ? [...hidden, id] : hidden };
}

/** A column's sort way, or null for none. */
export type SortWay = 'ascending' | 'descending' | null;

/**
 * Settings sorted by column `id` alone, the way a column's menu sorts, or
 * with its sort taken off when `way` is null.
 */
export function withSort<S extends Pick<DatabaseViewSettings, 'sorts'>>(
  settings: S,
  id: string,
  way: SortWay,
): S {
  const sorts = way
    ? [{ property: id, direction: way }]
    : settings.sorts.filter((sort) => sort.property !== id);
  return { ...settings, sorts };
}

/** A width a column can have: whole pixels within the bounds. */
export const columnWidth = (width: number): number =>
  Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(width, MAX_COLUMN_WIDTH)));

/** Settings with column `id` at `width`, or back to its own width. */
export function withWidth<S extends Pick<DatabaseViewSettings, 'widths'>>(
  settings: S,
  id: string,
  width: number | undefined,
): S {
  const widths = { ...settings.widths };
  if (width === undefined) delete widths[id];
  else widths[id] = columnWidth(width);
  return { ...settings, widths };
}
