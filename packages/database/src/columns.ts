import type { DatabaseViewSettings, Property } from '@ariadne/contracts';

/*
 * A view's columns (#997): which properties it shows and in what order.
 * The app draws them; the host exports them as CSV (#914).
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
