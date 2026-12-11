/**
 * Redraws `root` with `render` now, or, while the user presses or types in
 * it, once they are done, so nothing is replaced under them. Returns the
 * `redraw`; `force` redraws at once, for the user's own actions.
 */
export function createRedrawGate(
  root: HTMLElement,
  render: () => void,
): (force?: boolean) => void {
  let pointerDown = false;
  let waiting = false;

  const typing = () => {
    const focused = document.activeElement;
    return (
      !!focused &&
      root.contains(focused) &&
      focused instanceof HTMLTextAreaElement
    );
  };

  const redraw = (force = false) => {
    if (!force && (pointerDown || typing())) {
      waiting = true;
      return;
    }
    waiting = false;
    render();
  };
  const later = () =>
    setTimeout(() => {
      if (waiting) redraw();
    }, 0);

  root.addEventListener('pointerdown', () => (pointerDown = true));
  document.addEventListener(
    'pointerup',
    () => {
      if (!pointerDown) return;
      pointerDown = false;
      // After the click that ends the press has run.
      later();
    },
    true,
  );
  root.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && root.contains(next)) return;
    later();
  });
  return redraw;
}
