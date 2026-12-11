// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVirtualList, DRAW_ALL_UP_TO } from './virtual-list.ts';

const ROW = 20;
const VIEW = 500;

/**
 * A list of `count` rows inside a scroller, in a window 500 px tall.
 * happy-dom does no layout, so the boxes are worked out here from
 * `scrollTop`.
 */
function setup(count: number, keep: () => (string | undefined)[] = () => []) {
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  const container = document.createElement('ul');
  scroller.append(container);
  document.body.append(scroller);
  let scrollTop = 0;
  container.getBoundingClientRect = () =>
    new DOMRect(0, -scrollTop, 300, count * ROW);
  container.getClientRects = () =>
    [new DOMRect(0, -scrollTop, 300, count * ROW)] as unknown as DOMRectList;
  const built: string[] = [];
  /** The rows drawn, top to bottom, each time a row was taken out. */
  const atRemoval: string[][] = [];
  const drawn = () =>
    [...container.children].flatMap((row) =>
      row instanceof HTMLElement && row.dataset.key ? [row.dataset.key] : [],
    );
  const list = createVirtualList<string>({
    container,
    key: (item) => item,
    render: (item) => {
      built.push(item);
      const row = document.createElement('li');
      row.dataset.key = item;
      row.tabIndex = -1;
      row.remove = () => {
        atRemoval.push(drawn());
        Element.prototype.remove.call(row);
      };
      row.scrollIntoView = () => {
        scrollTop = Number(item.slice(4)) * ROW;
      };
      return row;
    },
    spacer: () => document.createElement('li'),
    keep,
    rowHeight: ROW,
  });
  const items = Array.from({ length: count }, (_, at) => `row ${at}`);
  list.setItems(items);
  return {
    list,
    container,
    built,
    scrollTo(top: number) {
      scrollTop = top;
      scroller.dispatchEvent(new Event('scroll'));
    },
    drawn,
    atRemoval,
    gaps: () =>
      [...container.querySelectorAll<HTMLElement>('.virtual-gap')].map(
        (gap) => gap.style.height,
      ),
  };
}

const height = window.innerHeight;
beforeEach(() => {
  window.innerHeight = VIEW;
});
afterEach(() => {
  window.innerHeight = height;
  document.body.replaceChildren();
});

describe('virtual list', () => {
  it('draws every row of a short list', () => {
    const t = setup(DRAW_ALL_UP_TO);
    expect(t.drawn()).toHaveLength(DRAW_ALL_UP_TO);
    expect(t.gaps()).toEqual([]);
  });

  it('draws only the rows in view, and a margin, of a long list', () => {
    const t = setup(1000);
    // The view and a 400 px margin below it: 900 px.
    expect(t.drawn()).toEqual(
      Array.from({ length: 45 }, (_, at) => `row ${at}`),
    );
    expect(t.gaps()).toEqual(['19100px']);
    expect(t.built).toHaveLength(45);
  });

  it('follows the scroll, keeping the rows it drew already', () => {
    const t = setup(1000);
    const row30 = t.list.row('row 30');
    t.scrollTo(600);
    // From 400 px above the view to 400 px below it.
    expect(t.drawn()[0]).toBe('row 10');
    expect(t.drawn().at(-1)).toBe('row 74');
    expect(t.gaps()).toEqual(['200px', '18500px']);
    expect(t.list.row('row 30')).toBe(row30);
    // Rows 45 to 74 are new; the others were reused.
    expect(t.built).toHaveLength(75);
  });

  it('keeps the focused row drawn, and focused, when it scrolls away', () => {
    const t = setup(1000);
    const row = t.list.row('row 3')!;
    row.focus();
    t.scrollTo(10_000);
    expect(t.drawn()).toContain('row 3');
    expect(t.list.row('row 3')).toBe(row);
    expect(document.activeElement).toBe(row);
    expect(t.drawn()[1]).toBe('row 480');
    // Rows 0 to 2, then 4 to 479, stand in gaps around it.
    expect(t.gaps()[0]).toBe('60px');
    expect(t.gaps()[1]).toBe(`${476 * ROW}px`);
  });

  it('keeps the rows `keep` names', () => {
    let dragged: string | undefined = 'row 10';
    const t = setup(1000, () => [dragged]);
    t.scrollTo(10_000);
    expect(t.drawn()[0]).toBe('row 10');
    dragged = undefined;
    t.scrollTo(12_000);
    expect(t.drawn()).not.toContain('row 10');
  });

  it('draws a row far down and scrolls to it', () => {
    const t = setup(1000);
    const row = t.list.reveal('row 900');
    expect(row?.dataset.key).toBe('row 900');
    expect(t.drawn()).toContain('row 899');
    expect(t.list.reveal('nowhere')).toBeUndefined();
  });

  it('puts new rows in before it takes the old ones out', () => {
    // Taking out a focused row fires its blur, whose handlers may read the
    // layout: the rows in view must already stand where they will stay.
    const t = setup(1000);
    t.list.setItems(Array.from({ length: 1000 }, (_, at) => `row ${at}`));
    const first = t.atRemoval[0]!;
    expect(first.slice(0, 45)).toEqual(t.drawn());
    expect(first).toHaveLength(90);
  });

  it('draws every row in view afresh with new items', () => {
    const t = setup(1000);
    const before = t.list.row('row 1');
    t.list.setItems(['row 1', 'row 2']);
    expect(t.drawn()).toEqual(['row 1', 'row 2']);
    expect(t.list.row('row 1')).not.toBe(before);
  });

  it('keeps the rows drawn when items grow at either end', () => {
    const t = setup(1000);
    const row3 = t.list.row('row 3');
    const items = Array.from({ length: 1000 }, (_, at) => `row ${at}`);
    t.list.update(['row new', ...items, 'row end']);
    expect(t.list.row('row 3')).toBe(row3);
    expect(t.drawn()[0]).toBe('row new');
    // Only the new row in view was built.
    expect(t.built).toHaveLength(46);
  });

  it('stops following the scroll once disposed', () => {
    const t = setup(1000);
    t.list.dispose();
    t.scrollTo(10_000);
    expect(t.drawn()[0]).toBe('row 0');
  });

  it('measures the rows a draw adds, not those it keeps', () => {
    const tall = new Set<string>();
    const heightOf = (row: HTMLElement) =>
      tall.has(row.dataset.key ?? '') ? 3 * ROW : ROW;
    const offset = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetHeight',
    );
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return heightOf(this);
      },
    });
    try {
      const t = setup(1000);
      // Row 20 grows while it stays drawn: no resize told the list yet,
      // and a scroll does not measure it again.
      tall.add('row 20');
      t.scrollTo(600);
      expect(t.gaps()[0]).toBe('200px');
      // A row drawn now is measured at once.
      tall.add('row 80');
      t.scrollTo(1200);
      expect(t.drawn()).toContain('row 80');
      t.scrollTo(2400);
      // Row 80, measured when drawn, is 40 px taller; row 20 as first seen.
      const drawnHeight = t
        .drawn()
        .reduce((sum, key) => sum + (key === 'row 80' ? 3 * ROW : ROW), 0);
      const gapHeight = t.gaps().reduce((sum, gap) => sum + parseFloat(gap), 0);
      expect(drawnHeight + gapHeight).toBe(1000 * ROW + 2 * ROW);
    } finally {
      if (offset)
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offset);
    }
  });
});
