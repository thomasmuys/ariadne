import type { Editor } from '@ariadne/editor';

/** A point's box on screen, as `coordsAtPos` gives it. */
interface Coords {
  left: number;
  top: number;
  bottom: number;
}

interface Size {
  width: number;
  height: number;
}

export interface PlaceBarOptions {
  /** Where the selection starts and ends. */
  start: Coords;
  end: Coords;
  /** The bar's size, and the window's. */
  size: Size;
  window: Size;
  /** Room between the bar and the selection or the window's edge. */
  gap: number;
}

/**
 * Where the bar goes: above the selection's start, or below its end when
 * there is no room above, kept inside the window. Undefined once the
 * selection is out of view.
 */
export function placeBar({
  start,
  end,
  size,
  window: view,
  gap,
}: PlaceBarOptions): { left: number; top: number } | undefined {
  if (end.bottom < 0 || start.top > view.height) return undefined;
  const above = start.top - size.height - gap;
  const top =
    above >= gap
      ? above
      : Math.min(end.bottom + gap, view.height - size.height - gap);
  const left = Math.max(
    gap,
    Math.min(start.left, view.width - size.width - gap),
  );
  return { left, top: Math.max(gap, top) };
}

/**
 * Moves `bar` over `editor`'s selection (see `placeBar`); false, leaving it
 * where it was, when the selection is out of view.
 */
export function placeOver(
  bar: HTMLElement,
  editor: Editor,
  gap: number,
): boolean {
  const { from, to } = editor.state.selection;
  const spot = placeBar({
    start: editor.view.coordsAtPos(from),
    end: editor.view.coordsAtPos(to),
    size: { width: bar.offsetWidth, height: bar.offsetHeight },
    window: { width: window.innerWidth, height: window.innerHeight },
    gap,
  });
  if (!spot) return false;
  bar.style.left = `${spot.left}px`;
  bar.style.top = `${spot.top}px`;
  return true;
}

/**
 * Calls `place` whenever something placed over the text may have moved on
 * screen without an edit: the window scrolls or resizes, or an element the
 * returned observer watches changes size (an image loads, a toggle folds).
 */
export function followOnScreen(place: () => void): ResizeObserver {
  window.addEventListener('scroll', place, { capture: true, passive: true });
  window.addEventListener('resize', place);
  return new ResizeObserver(place);
}
