import type { CardSize, DatabaseRow } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { createVirtualList } from '../../virtual-list/virtual-list.ts';
import { cardElement, cardKey, cardStamp, type CardRef } from './card.ts';
import { ONE_LANE } from './card-groups.ts';
import type { CardLayout, CardsModel, LayoutHooks } from './layout.ts';

/*
 * The gallery (#909): cards in a grid, as many across as fit at the view's
 * card size, with their covers on top. It draws only the grid's rows in
 * view, and lays them out again when the width changes how many fit.
 */

/** A card's narrowest width at each size, and its whole height, cover included. */
const SIZES: Record<CardSize, { width: number; height: number }> = {
  small: { width: 180, height: 200 },
  medium: { width: 240, height: 250 },
  large: { width: 320, height: 320 },
};

/** The space between cards, as `.db-gallery-row` has it. */
const GAP = 12;

/** The room the gallery has for cards: its width less its padding. */
function roomOf(element: HTMLElement): number {
  const style = getComputedStyle(element);
  const padding =
    (parseFloat(style.paddingLeft) || 0) +
    (parseFloat(style.paddingRight) || 0);
  return element.clientWidth - padding;
}

/** How many cards of `width` fit across `room` pixels. */
const cardsAcross = (room: number, width: number): number =>
  Math.max(1, Math.floor((room + GAP) / (width + GAP)));

interface GridRow {
  key: string;
  rows: readonly DatabaseRow[];
}

const refOf = (row: DatabaseRow): CardRef => ({
  row: row.id,
  group: '',
  lane: ONE_LANE,
});

export function createGalleryLayout(hooks: LayoutHooks): CardLayout {
  const element = el('ul', { className: 'db-gallery' });
  let model: CardsModel | undefined;
  let across = 1;
  /** Each card's grid row, by card key, for `reveal`. */
  let rowOf = new Map<string, string>();

  const list = createVirtualList<GridRow>({
    container: element,
    key: (row) => row.key,
    render: (grid) => {
      const look = model?.look;
      const item = el('li', { className: 'db-gallery-row' });
      item.style.setProperty('--across', String(across));
      if (!look) return item;
      const cards = el('ul', { className: 'db-gallery-cards' });
      cards.append(
        ...grid.rows.map((row) =>
          cardElement(row, refOf(row), look, hooks.card),
        ),
      );
      item.append(cards);
      return item;
    },
    spacer: () => el('li'),
    rowHeight: SIZES.medium.height + GAP,
    stamp: (grid) => {
      const look = model?.look;
      if (!look) return '';
      const cards = grid.rows.map((row) => cardStamp(row, look));
      return [across, ...cards].join('\n');
    },
  });

  function layOut(): void {
    if (!model) return;
    const size = SIZES[model.settings.cardSize];
    across = cardsAcross(roomOf(element), size.width);
    const rows = model.rows;
    const grid: GridRow[] = [];
    rowOf = new Map();
    for (let at = 0; at < rows.length; at += across) {
      const chunk = rows.slice(at, at + across);
      // Keyed by its first card and width, so a measured height holds.
      const key = `${across}:${chunk[0]?.id ?? at}`;
      for (const row of chunk) rowOf.set(cardKey(refOf(row)), key);
      grid.push({ key, rows: chunk });
    }
    list.update(grid);
  }

  let frame: number | undefined;
  const resized =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          // In the next frame: drawing in the callback would resize it again.
          frame ??= requestAnimationFrame(() => {
            frame = undefined;
            const size = model && SIZES[model.settings.cardSize];
            if (size && cardsAcross(roomOf(element), size.width) !== across)
              layOut();
          });
        });
  resized?.observe(element);

  return {
    element,
    get across() {
      return across;
    },
    draw(next) {
      model = next;
      element.dataset.size = next.settings.cardSize;
      element.dataset.cover = next.settings.cover;
      layOut();
    },
    reveal(key) {
      const grid = rowOf.get(key);
      const item = grid === undefined ? undefined : list.reveal(grid);
      return (
        item
          ?.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)
          ?.querySelector<HTMLElement>('.db-card-open') ?? undefined
      );
    },
    dispose() {
      list.dispose();
      resized?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
