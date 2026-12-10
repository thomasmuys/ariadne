import type {
  BrowserAction,
  ViewBounds,
} from '../../browser-tabs/browser-state.ts';

/** Menus and dialogs that the page, drawn over the window, would hide. */
const OVERLAYS = '[role="dialog"], .menu, [aria-modal="true"]';
/**
 * The notice bar, which floats over the bottom of the view while the sidebar
 * is hidden: the page stops above it instead of hiding it.
 */
const FLOATING = '#notice';
/** Space left between the page and a notice over it: `--space-3`, as the notice sits from the window's edge. */
const FLOATING_GAP = 12;

/**
 * Keeps main told where the browser view's page area is. Pages are drawn
 * over the window, above any menu or dialog, so while one is open outside
 * the view the page is hidden instead.
 */
export function watchPagePlacement(options: {
  /** The browser view, whose own menus never hide the page. */
  root: HTMLElement;
  page: HTMLElement;
  visible(): boolean;
  send(action: BrowserAction): void;
}): () => void {
  const { root, page, visible, send } = options;
  let last = '';
  let watching = false;
  // Menus and dialogs open by losing `hidden` or by being added. Watched only
  // while the view shows, so typing in a page costs nothing.
  const overlays = new MutationObserver(update);

  function covered(): boolean {
    for (const element of document.querySelectorAll<HTMLElement>(OVERLAYS)) {
      if (root.contains(element) || element.closest('[hidden]')) continue;
      if (element.checkVisibility()) return true;
    }
    return false;
  }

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
    if (action.shown && !covered()) {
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
