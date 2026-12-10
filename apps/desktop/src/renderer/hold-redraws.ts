/**
 * Tells when a redraw of `rows` would lose something: typing not saved yet,
 * a Remove or Delete waiting for its second press, a menu (`select`) in use
 * whose popup a redraw would close, or a button being pressed
 * (leaving a field saves it on the way to the click). Calls `redraw` once
 * the user lets go or leaves a field, to draw what waited.
 */
export function holdRedraws(
  rows: HTMLElement,
  redraw: () => void,
): () => boolean {
  let pressing = false;
  const later = () => setTimeout(redraw, 0);
  rows.addEventListener('focusout', (event) => {
    // Chromium fires `focusout` on a focused row that a redraw removes.
    // Redrawing for it, and putting the focus back on the new row, would
    // start the next redraw: the user left nothing.
    const left = event.target;
    setTimeout(() => {
      if (left instanceof Node && !left.isConnected) return;
      redraw();
    }, 0);
  });
  rows.addEventListener('pointerdown', () => {
    pressing = true;
  });
  document.addEventListener('pointerup', () => {
    if (!pressing) return;
    pressing = false;
    later();
  });
  return () =>
    pressing ||
    (document.activeElement instanceof HTMLSelectElement &&
      rows.contains(document.activeElement)) ||
    rows.querySelector('[data-typed="true"], [data-armed="true"]') !== null;
}

/** What a list drew last, so it draws again only when that changed. */
export interface DrawnState {
  /** Remembers `state`; true when it differs from what was drawn last. */
  changed(state: unknown): boolean;
  /** Makes the next `changed` true, to put back what a refused change left. */
  forget(): void;
}

export function drawnState(): DrawnState {
  let drawn: string | undefined;
  return {
    changed(state) {
      const next = JSON.stringify(state);
      if (next === drawn) return false;
      drawn = next;
      return true;
    },
    forget() {
      drawn = undefined;
    },
  };
}
