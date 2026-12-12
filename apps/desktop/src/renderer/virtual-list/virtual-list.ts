import { segments, spanAt, type Span } from './rows-in-view.ts';

/** Lists up to this many rows draw them all; longer ones draw what is in view. */
export const DRAW_ALL_UP_TO = 200;

/** Pixels drawn beyond each edge of the window, so scrolling finds rows ready. */
const OVERSCAN = 400;

export interface VirtualListOptions<T> {
  /** The element whose children are the rows: a `ul` or a `tbody`. */
  container: HTMLElement;
  key(item: T): string;
  /** Builds a row; `index` is its place in the whole list. */
  render(item: T, index: number): HTMLElement;
  /**
   * An empty element that may stand among the rows (an `li`, a `tr` with a
   * cell spanning the table); the list sets its height.
   */
  spacer(): HTMLElement;
  /** Rows to keep drawn wherever the list scrolls, besides the focused one. */
  keep?(): Iterable<string | undefined>;
  /** A row's height in pixels before it has been drawn and measured. */
  rowHeight: number;
  /**
   * What a row draws, for `update`: a drawn row whose stamp changed is
   * drawn again, the others stay as they are.
   */
  stamp?(item: T): string;
}

export interface VirtualList<T> {
  /** Shows `items`, drawing every row in view afresh. */
  setItems(items: readonly T[]): void;
  /**
   * Shows `items`, keeping the rows drawn already as they are: for lists
   * that grow at either end and whose rows change in place (a run's
   * timeline).
   */
  update(items: readonly T[]): void;
  /** The row of `key` if it is drawn. */
  row(key: string): HTMLElement | undefined;
  /** Draws the row of `key`, scrolls it into view and returns it. */
  reveal(key: string): HTMLElement | undefined;
  /** Stops following scrolls and resizes, for a list that is thrown away. */
  dispose(): void;
}

/**
 * Tells screen readers where a row stands among `size`, since a long list
 * draws only some of them. Returns the row.
 */
export function markPosition<R extends HTMLElement>(
  row: R,
  index: number,
  size: number,
): R {
  row.setAttribute('aria-posinset', String(index + 1));
  row.setAttribute('aria-setsize', String(size));
  return row;
}

/**
 * A list that draws only the rows on screen, plus a margin, once it is
 * longer than `DRAW_ALL_UP_TO`: spacers stand in for the rest, so the
 * scrollbar, scroll position and the rows' places stay as if all were
 * there. The row with keyboard focus, and any row `keep` names, stays drawn
 * and untouched while the list scrolls, so focus and drags survive.
 */
/** The stamp each drawn row was drawn with (see `stamp`). */
const stampOf = new WeakMap<HTMLElement, string>();

export function createVirtualList<T>(
  options: VirtualListOptions<T>,
): VirtualList<T> {
  const { container } = options;
  let items: readonly T[] = [];
  let keys: string[] = [];
  let indexOf = new Map<string, number>();
  /** Rows drawn now, by key. */
  let drawn = new Map<string, HTMLElement>();
  /** Measured heights by key; they outlive a redraw. */
  const measured = new Map<string, number>();
  let span: Span = { start: 0, end: 0 };
  /** A row `reveal` draws before it is scrolled to. */
  let revealing: string | undefined;
  /** Draws so far, so a `follow` waiting for a frame knows if one came first. */
  let drawCount = 0;
  /** `heights()` until rows are measured again or the items change. */
  let cachedHeights: number[] | undefined;
  /** Each measured row's own height, to tell when one changed. */
  const offsets = new Map<string, number>();
  /** The list's height at its last resize: 0 while hidden. */
  let lastHeight: number | undefined;

  const virtual = () => items.length > DRAW_ALL_UP_TO;

  /**
   * Each row's height: measured once drawn, the fixed guess until then. A
   * guess that followed the measured rows (an average) would resize the
   * spacer above the view on every redraw and move the rows under the user.
   */
  function heights(): number[] {
    // Kept between scrolls: a long list asks on every scroll event.
    cachedHeights ??= keys.map((key) => measured.get(key) ?? options.rowHeight);
    return cachedHeights;
  }

  /** The rows in view, plus the margin, given the rows' heights. */
  function spanInView(rowHeights: readonly number[]): Span {
    if (!virtual()) return { start: 0, end: items.length };
    // The window, not the scrolling ancestor: an ancestor that only
    // scrolls sideways (a wide table's) reports a vertical overflow too.
    // Whatever scrolls, no more than the window shows.
    const box = container.getBoundingClientRect();
    const top = -box.top;
    const bottom = window.innerHeight - box.top;
    return spanAt(rowHeights, top - OVERSCAN, bottom + OVERSCAN);
  }

  /** Indexes of the rows that stay drawn wherever the list scrolls. */
  function keptRows(): number[] {
    const wanted = [focusedKey(), revealing, ...(options.keep?.() ?? [])];
    return wanted.flatMap((key) => {
      const index = key === undefined ? undefined : indexOf.get(key);
      return index === undefined ? [] : [index];
    });
  }

  function focusedKey(): string | undefined {
    const active = document.activeElement;
    if (!active || !container.contains(active)) return undefined;
    for (const [key, row] of drawn) if (row.contains(active)) return key;
    return undefined;
  }

  /** Puts the rows in place, reusing drawn ones unless `fresh` (see `stamp`). */
  function draw(fresh: boolean): void {
    drawCount += 1;
    const rowHeights = heights();
    span = spanInView(rowHeights);
    const next = new Map<string, HTMLElement>();
    const nodes = segments(rowHeights, span, keptRows()).map((segment) => {
      if (segment.kind === 'gap') return gap(segment.height);
      const key = keys[segment.index]!;
      const item = items[segment.index]!;
      const stamp = options.stamp?.(item) ?? '';
      const old = fresh ? undefined : drawn.get(key);
      let row = old && stampOf.get(old) === stamp ? old : undefined;
      row ??= options.render(item, segment.index);
      next.set(key, row);
      stampOf.set(row, stamp);
      return row;
    });
    putInPlace(container, nodes);
    drawn = next;
    // New rows, and any kept row that grew meanwhile: reading a height is
    // cheap once the first read laid the list out.
    if (virtual() && measure(next, measured, offsets)) {
      cachedHeights = undefined;
    }
  }

  function gap(height: number): HTMLElement {
    const spacer = options.spacer();
    spacer.classList.add('virtual-gap');
    spacer.setAttribute('aria-hidden', 'true');
    spacer.style.height = `${height}px`;
    return spacer;
  }

  /** Draws what came into view since the last draw. */
  function follow(): void {
    if (!virtual() || container.getClientRects().length === 0) return;
    const now = spanInView(heights());
    if (now.start !== span.start || now.end !== span.end) draw(false);
  }

  /** A `follow` waiting for the next frame, if any. */
  let followFrame: number | undefined;
  const stop = followScrolls(container, follow, () => {
    // A drawn row that grew or shrank (a tool's output opened) resizes the
    // list. Only rows whose height changed are measured again: the list's
    // own draws resize it on nearly every scroll (#799).
    if (virtual() && measure(drawn, measured, offsets)) {
      cachedHeights = undefined;
    }
    const height = container.offsetHeight;
    const shown = lastHeight === 0 && height > 0;
    lastHeight = height;
    // A list shown again draws at once, or one frame shows only spacers.
    if (shown) return follow();
    // Otherwise drawing here would resize the list inside its own resize
    // callback: the browser lays the page out twice and reports a
    // "ResizeObserver loop" error, which the window sends to the host, on
    // every frame that scrolls (#799). The next frame draws it, unless a
    // scroll drew first: drawing again then would draw each frame twice.
    const draws = drawCount;
    followFrame ??= requestAnimationFrame(() => {
      followFrame = undefined;
      if (drawCount === draws) follow();
    });
  });

  function show(next: readonly T[], fresh: boolean): void {
    items = next;
    keys = items.map(options.key);
    cachedHeights = undefined;
    indexOf = new Map(keys.map((key, index) => [key, index]));
    draw(fresh);
  }

  return {
    setItems: (next) => show(next, true),
    update: (next) => show(next, false),
    row: (key) => drawn.get(key),
    reveal(key) {
      if (!indexOf.has(key)) return undefined;
      revealing = key;
      try {
        if (!drawn.has(key)) draw(false);
        drawn.get(key)?.scrollIntoView({ block: 'nearest' });
        // Fill in around it now rather than a frame later.
        follow();
      } finally {
        revealing = undefined;
      }
      return drawn.get(key);
    },
    dispose() {
      stop();
      if (followFrame !== undefined) cancelAnimationFrame(followFrame);
    },
  };
}

/**
 * Makes `nodes` the children of `container`, in order, keeping those that
 * are there already where they are.
 */
function putInPlace(container: HTMLElement, nodes: readonly Element[]): void {
  // New rows go where the old ones stood, and the old ones leave after.
  // Removing a focused row fires its blur at once; a handler that reads
  // the layout then must find the list as tall, and the rows in view in
  // place, or the scroll position jumps. The old rows may not anchor the
  // scroll meanwhile: the browser would follow them down.
  const keep = new Set<Element>(nodes);
  const old = [...container.children].filter((child) => !keep.has(child));
  for (const child of old) {
    if (child instanceof HTMLElement) child.style.overflowAnchor = 'none';
  }
  let cursor = container.firstElementChild;
  for (const node of nodes) {
    if (node.parentElement === container) {
      // A row kept from before: the new ones up to it are in.
      while (cursor && cursor !== node) cursor = cursor.nextElementSibling;
      cursor = node.nextElementSibling;
    } else container.insertBefore(node, cursor);
  }
  for (const child of old) child.remove();
}

/**
 * Calls `follow` when anything around `container` scrolls or the window
 * resizes, and `resized` when the list itself changes size (shown again
 * after being hidden, a row grew). Returns what stops it.
 */
function followScrolls(
  container: HTMLElement,
  follow: () => void,
  resized: () => void,
): () => void {
  // Scroll events don't bubble; catching them on the way down sees every
  // scrolling ancestor's.
  const onScroll = (event: Event) => {
    if (event.target instanceof Node && event.target.contains(container)) {
      follow();
    }
  };
  document.addEventListener('scroll', onScroll, {
    capture: true,
    passive: true,
  });
  const resizes =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(resized);
  resizes?.observe(container);
  window.addEventListener('resize', follow);
  return () => {
    document.removeEventListener('scroll', onScroll, { capture: true });
    resizes?.disconnect();
    window.removeEventListener('resize', follow);
  };
}

/**
 * Each drawn row's height with the space below it: a row's bottom margin
 * (a run's timeline spaces its events so) belongs to it, or a spacer
 * standing in for many rows comes out short and the rows jump. Only rows
 * new to `offsets`, or whose height changed, are measured. Says whether
 * any was.
 */
function measure(
  drawn: ReadonlyMap<string, HTMLElement>,
  measured: Map<string, number>,
  offsets: Map<string, number>,
): boolean {
  let changed = false;
  for (const [key, row] of drawn) {
    const height = row.offsetHeight;
    if (height === 0 || offsets.get(key) === height) continue;
    offsets.set(key, height);
    measured.set(
      key,
      height + parseFloat(getComputedStyle(row).marginBottom || '0'),
    );
    changed = true;
  }
  return changed;
}
