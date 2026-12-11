/** A tab of the row, as a drag needs it. */
export interface DragTab {
  id: string;
  pinned: boolean;
}

/**
 * Where a dragged tab goes, from 0 in the row without it: before or `after`
 * the tab it was dropped on (main's `TabList.moveBeside` does the same). Undefined when it would not move, or the two are not both
 * pinned or both not (a tab is pinned from its menu, not by a drag).
 */
export function dropPlace(
  tabs: readonly DragTab[],
  dragged: string,
  over: string,
  after: boolean,
): number | undefined {
  const from = tabs.findIndex((tab) => tab.id === dragged);
  const target = tabs.findIndex((tab) => tab.id === over);
  if (from < 0 || target < 0 || from === target) return undefined;
  if (tabs[from]!.pinned !== tabs[target]!.pinned) return undefined;
  // Taken out first, the tabs after it move one place left.
  const to = target + (after ? 1 : 0) - (from < target ? 1 : 0);
  return to === from ? undefined : to;
}

export interface TabDragOptions {
  /** The tab row. */
  root: HTMLElement;
  /** The tabs as last drawn, in order. */
  tabs(): readonly DragTab[];
  /** Moves tab `id` before or `after` tab `over`. */
  move(id: string, over: string, after: boolean): void;
  /** A drag ended, dropped or not: a redraw held back can run. */
  ended(): void;
}

const itemOf = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest<HTMLElement>('.browser-tab') ?? undefined)
    : undefined;

/**
 * Drag a tab along the row to reorder it. A marker shows whether it lands
 * before or after the tab under the pointer; pinned and other tabs refuse
 * each other's.
 */
export function attachTabDrag(options: TabDragOptions): {
  /** Whether a tab is being dragged, so redraws wait. */
  readonly active: boolean;
} {
  const { root } = options;
  let dragging: string | undefined;

  function clearMarks(): void {
    for (const item of root.querySelectorAll<HTMLElement>('[data-drop]')) {
      delete item.dataset.drop;
    }
  }

  function end(): void {
    if (dragging === undefined) return;
    dragging = undefined;
    clearMarks();
    options.ended();
  }

  /** The tab under the pointer and the place the dragged one would take. */
  function target(event: DragEvent) {
    const item = itemOf(event.target);
    const over = item?.dataset.id;
    if (!item || !over || dragging === undefined) return undefined;
    const box = item.getBoundingClientRect();
    const after = event.clientX > box.left + box.width / 2;
    const to = dropPlace(options.tabs(), dragging, over, after);
    return to === undefined ? undefined : { item, over, after };
  }

  root.addEventListener('dragstart', (event) => {
    const item = itemOf(event.target);
    if (!item?.dataset.id || !event.dataTransfer) return;
    dragging = item.dataset.id;
    event.dataTransfer.effectAllowed = 'move';
    // A type of its own, so a tab dropped on a page or field types nothing.
    event.dataTransfer.setData('application/x-ariadne-tab', dragging);
  });
  root.addEventListener('dragover', (event) => {
    const found = target(event);
    clearMarks();
    if (!found) return;
    event.preventDefault();
    found.item.dataset.drop = found.after ? 'after' : 'before';
  });
  root.addEventListener('drop', (event) => {
    const found = target(event);
    const id = dragging;
    end();
    if (!found || !id) return;
    event.preventDefault();
    // Named by id: main's row may have changed while redraws waited.
    options.move(id, found.over, found.after);
  });
  // A drag that ends anywhere, or loses its own events, must not hold the
  // row's redraws forever (docs/lessons.md, PR #361).
  document.addEventListener('dragend', end);
  document.addEventListener('drop', end);

  return {
    get active() {
      return dragging !== undefined;
    },
  };
}
