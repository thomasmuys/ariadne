/**
 * Takes `element` (a menu or popover) out of the window once its closing
 * fade (styles/motion.css) ends, or at once when nothing fades, as with
 * reduced motion. It is `hidden` and inert straight away, so nothing waits:
 * it takes no clicks, focus or keys, checks for an open overlay skip it, and
 * it gives up its ids for the next one to open.
 */
export function removeAfterFade(element: HTMLElement): void {
  for (const named of [element, ...element.querySelectorAll('[id]')]) {
    named.removeAttribute('id');
  }
  element.inert = true;
  element.hidden = true;
  if (element.popover) element.hidePopover();
  // The tests' happy-dom has no animations.
  const fades = 'getAnimations' in element ? element.getAnimations() : [];
  if (fades.length === 0) {
    element.remove();
    return;
  }
  void Promise.allSettled(fades.map((fade) => fade.finished)).then(() =>
    element.remove(),
  );
}
