import { overlayOpen } from '../modal.ts';
import type {
  BrowserAction,
  ViewBounds,
} from '../../browser-tabs/browser-state.ts';

/**
 * The notice bar, which floats over the bottom of the view while the sidebar
 * is hidden, and a tip card: the page stops above them instead of hiding them.
 */
const FLOATING = '#notice, .tip-card';
/** Space left between the page and a notice over it: `--space-3`, as the notice sits from the window's edge. */
const FLOATING_GAP = 12;

/**
 * Keeps main told where the browser view's page area is. Pages are drawn
 * over the window, above any menu or dialog, so while one is open (the
 * view's own profile menu included) the page is hidden instead.
 */
export function watchPagePlacement(options: {
  page: HTMLElement;
  visible(): boolean;
  send(action: BrowserAction): void;
}): () => void {
  const { page, visible, send } = options;
  let last = '';
  let watching = false;
  // Menus and dialogs open by losing `hidden` or by being added. Watched only
  // while the view shows, so typing in a page costs nothing.
  const overlays = new MutationObserver(update);

  /** The page area's bounds, short of any notice floating over its bottom. */
  function clearOfFloating(area: HTMLElement): ViewBounds {
    const { x, y, width, height } = area.getBoundingClientRect();
    let bottom = y + height;
    for (const element of document.querySelectorAll<HTMLElement>(FLOATING)) {
      if (element.hidden || !element.checkVisibility()) continue;
      const over = element.getBoundingClientRect();
      const overlaps =
        over.left < x + width &&
        over.right > x &&
        over.top < bottom &&
        over.bottom > y;
      if (overlaps) bottom = Math.max(y, over.top - FLOATING_GAP);
    }
    return { x, y, width, height: bottom - y };
  }

  /** Sends where the page goes, or that nothing should show; once per change. */
  function update(): void {
    if (visible() !== watching) {
      watching = visible();
      if (watching) {
        overlays.observe(document.body, {
          attributes: true,
          attributeFilter: ['hidden', 'open'],
          childList: true,
          subtree: true,
        });
      } else overlays.disconnect();
    }
    let action: BrowserAction = { type: 'layout', shown: visible() };
    if (action.shown && !overlayOpen()) {
      action = { ...action, bounds: clearOfFloating(page) };
    }
    const key = JSON.stringify(action);
    if (key === last) return;
    last = key;
    send(action);
  }

  new ResizeObserver(update).observe(page);
  window.addEventListener('resize', update);
  return update;
}
