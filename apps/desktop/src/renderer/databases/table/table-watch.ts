/*
 * What a database table follows outside its own elements: where the
 * keyboard is, and whether it still shows. Both stop once `signal` aborts,
 * so a table in a page's database block lets go when the block goes.
 */

/** Where the keyboard can go and still count as in the table. */
const BESIDE = '.property-popover, .menu-floating, #palette, #notice';

export interface TableWatch {
  /** The table's section. */
  root: HTMLElement;
  signal: AbortSignal;
  /**
   * The keyboard went into the table (true), or somewhere else than its
   * menus, the palette or a notice (false).
   */
  active(on: boolean): void;
  /**
   * Another view (Tasks, Home, History, a tab) took the table's place: the
   * peek lies over the window, so it goes with the table, as do its fields.
   */
  hidden(): void;
}

export function watchTable({ root, signal, active, hidden }: TableWatch) {
  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (root.contains(target)) active(true);
      else if (!target.closest(BESIDE)) active(false);
    },
    { signal },
  );
  if (typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    if (root.getClientRects().length === 0) hidden();
  });
  observer.observe(root);
  signal.addEventListener('abort', () => observer.disconnect());
}
