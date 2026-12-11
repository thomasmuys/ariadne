/** A box on screen, as `getBoundingClientRect` gives it. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
}

/** Where an open menu goes, in viewport pixels. */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly maxHeight: number;
}

/** Room kept between the menu and the window's edges. */
const MARGIN = 8;
const GAP = 4;

/**
 * Places a menu `width` × `height` under `anchor`, or above it when it fits
 * better there, inside a `viewport` of that size. A tall menu gets the room
 * on its side as its height and scrolls.
 */
export function placeMenu(
  anchor: Box,
  menu: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
): Placement {
  const below = viewport.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  const left = Math.max(
    MARGIN,
    Math.min(anchor.left, viewport.width - menu.width - MARGIN),
  );
  if (menu.height <= below || below >= above) {
    return {
      left,
      top: anchor.bottom + GAP,
      maxHeight: Math.max(below, 0),
    };
  }
  const height = Math.min(menu.height, above);
  return { left, top: anchor.top - GAP - height, maxHeight: above };
}

/**
 * `left` moved so a menu `width` wide never runs past the right edge of
 * `panel`; a panel narrower than the menu has it reach left over what is
 * beside it, still inside the window.
 */
export function inside(
  left: number,
  width: number,
  panel: { readonly right: number },
): number {
  return Math.max(MARGIN, Math.min(left, panel.right - MARGIN - width));
}
