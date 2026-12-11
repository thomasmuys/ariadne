import { currentView } from '../current-view.ts';

/**
 * Where the tip card lives: at the foot of the sidebar, above notices and
 * the host's status, so it never covers a view's controls, the message box
 * or a scrollbar, at any width (docs/design.md, Tip).
 */
export function placeCard(card: HTMLElement): void {
  const notice = document.getElementById('notice');
  if (notice?.parentElement) notice.before(card);
  else document.getElementById('sidebar')?.append(card);
}

/** Whether the card has its place now: it is in the window and the sidebar shows. */
export function cardPlaced(card: HTMLElement): boolean {
  return (
    card.isConnected && !document.body.classList.contains('sidebar-collapsed')
  );
}

/**
 * Calls `listener` when the view in the page's place changes or the sidebar
 * is hidden or shown, and for nothing else on the body.
 */
export function watchPlace(listener: () => void): () => void {
  const where = () =>
    `${currentView()} ${document.body.classList.contains('sidebar-collapsed')}`;
  let last = where();
  const observer = new MutationObserver(() => {
    const now = where();
    if (now === last) return;
    last = now;
    listener();
  });
  const main = document.querySelector('main');
  if (main) observer.observe(main, { attributeFilter: ['data-view'] });
  observer.observe(document.body, { attributeFilter: ['class'] });
  return () => observer.disconnect();
}

/**
 * Where the keyboard goes when the card hides under it and the control it
 * came from is gone from view: the current view's sidebar row, else the
 * page tree's row, else New page.
 */
export function focusAfterCard(): HTMLElement | undefined {
  return (
    document.querySelector<HTMLElement>(
      '#sidebar .nav-row[aria-pressed="true"]',
    ) ??
    document.querySelector<HTMLElement>('#page-tree [tabindex="0"]') ??
    document.querySelector<HTMLElement>('#new-page') ??
    undefined
  );
}
