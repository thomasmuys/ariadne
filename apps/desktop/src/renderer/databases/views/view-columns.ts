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

/** The database's properties in the view's order, hidden ones too. */
export function orderedProperties(
  properties: readonly Property[],
  settings: Pick<DatabaseViewSettings, 'order'>,
): Property[] {
  const byId = new Map(properties.map((p) => [p.id, p]));
  const listed = settings.order.flatMap((id) => {
    const property = byId.get(id);
    if (!property) return [];
    byId.delete(id);
    return [property];
  });
  // Properties added since follow, in the database's order.
  return [...listed, ...byId.values()];
}

/** The properties the view shows, in its order. */
export function shownProperties(
  properties: readonly Property[],
  settings: Pick<DatabaseViewSettings, 'order' | 'hidden'>,
): Property[] {
  const hidden = new Set(settings.hidden);
  return orderedProperties(properties, settings).filter(
    (p) => !hidden.has(p.id),
  );
}

/**
 * Settings with column `id` moved to place `to` among the shown columns
 * (0 is just after the title). Hidden columns keep their places.
 */
export function withColumnAt(
  settings: DatabaseViewSettings,
  properties: readonly Property[],
  id: string,
  to: number,
): DatabaseViewSettings {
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
export function withHidden(
  settings: DatabaseViewSettings,
  id: string,
  hide: boolean,
): DatabaseViewSettings {
  if (id === TITLE_FIELD) return settings;
  const hidden = settings.hidden.filter((h) => h !== id);
  return { ...settings, hidden: hide ? [...hidden, id] : hidden };
}

/** A width a column can have: whole pixels within the bounds. */
export const columnWidth = (width: number): number =>
  Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(width, MAX_COLUMN_WIDTH)));

/** Settings with column `id` at `width`, or back to its own width. */
export function withWidth(
  settings: DatabaseViewSettings,
  id: string,
  width: number | undefined,
): DatabaseViewSettings {
  const widths = { ...settings.widths };
  if (width === undefined) delete widths[id];
  else widths[id] = columnWidth(width);
  return { ...settings, widths };
}
