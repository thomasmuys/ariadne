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
  rows.addEventListener('focusout', later);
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
