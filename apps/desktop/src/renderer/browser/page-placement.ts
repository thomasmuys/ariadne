import type { BrowserAction } from '../../browser-tabs/browser-state.ts';

/** Menus and dialogs that the page, drawn over the window, would hide. */
const OVERLAYS = '[role="dialog"], .menu, [aria-modal="true"]';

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
      const { x, y, width, height } = page.getBoundingClientRect();
      action = { ...action, bounds: { x, y, width, height } };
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
