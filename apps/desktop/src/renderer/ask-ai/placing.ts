/** A point's box on screen, as `coordsAtPos` gives it. */
interface Coords {
  top: number;
  bottom: number;
}

export interface PlacePanelOptions {
  /** Where the text the panel is for starts and ends. */
  start: Coords;
  end: Coords;
  /** The text column: its left edge and width. */
  column: { left: number; width: number };
  /** The panel's size, and the window's. */
  size: { width: number; height: number };
  window: { width: number; height: number };
  /** Room between the panel and the text or the window's edge. */
  gap: number;
}

/**
 * Where the Ask AI menu or panel goes: under the text, lined up with the
 * column, or above it when there is no room below, always in the window.
 */
export function placePanel({
  start,
  end,
  column,
  size,
  window: view,
  gap,
}: PlacePanelOptions): { left: number; top: number } {
  const below = end.bottom + gap;
  const above = start.top - gap - size.height;
  const fitsBelow = below + size.height <= view.height - gap;
  const top = fitsBelow || above < gap ? below : above;
  const left = Math.min(column.left, view.width - size.width - gap);
  return {
    left: Math.max(gap, left),
    top: Math.max(gap, Math.min(top, view.height - size.height - gap)),
  };
}
