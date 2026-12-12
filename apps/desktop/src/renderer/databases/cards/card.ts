import type { DatabaseRow, Property } from '@ariadne/contracts';
import { valueOf } from '@ariadne/database';
import { el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import { prependIcon } from '../../page-icons/icon-label.ts';
import { cellOf } from '../property-display.ts';
import { linkStamp, openChip } from '../link-names.ts';

/*
 * One row as a card (#909): its cover in a gallery, its icon and title,
 * then the properties the view shows that hold a value, each as its cell
 * draws it, with the property's name in its tooltip. The title is the
 * card's button: Enter opens the row, Space peeks at it, and the arrows go
 * to the next card. The more button holds the rest.
 */

/** Where a card stands: its row, and its group and lane on the board. */
export interface CardRef {
  row: string;
  group: string;
  lane: string;
}

/** A card's key among the drawn cards, the same while it stays put. */
export const cardKey = ({ lane, group, row }: CardRef): string =>
  `${lane}|${group}|${row}`;

export interface CardLook {
  /** The properties to show, in the view's order. */
  shown: readonly Property[];
  icon(row: string): string;
  /** A gallery's cover: an address, null for none, undefined loading. */
  cover?: ((row: string) => string | null | undefined) | undefined;
  /** The hint the cards are described by, for their keys. */
  hint: string;
  /** Whether a card can be dragged to another group. */
  movable: boolean;
  /** Changes whenever the rest of the look does, so every card redraws. */
  version: number;
}

/**
 * What a card draws from `row` with `look`: a redraw that changes none of
 * it keeps the card as it is, focus and a press under way included.
 */
export function cardStamp(row: DatabaseRow, look: CardLook): string {
  const values = look.shown.map((property) => [
    row.values[property.id] ?? null,
    linkStamp(property, row.values[property.id]),
  ]);
  return JSON.stringify([
    look.version,
    row.title,
    row.editedBy,
    look.icon(row.id),
    look.cover?.(row.id),
    values,
  ]);
}

export interface CardHooks {
  /** A click on the title: opens the row. */
  open(ref: CardRef, byKeyboard: boolean): void;
  keydown(ref: CardRef, event: KeyboardEvent): void;
  /** Makes `card` the more button's card and opens its menu. */
  menu(ref: CardRef, button: HTMLButtonElement): void;
  dragStart(ref: CardRef, card: HTMLElement, event: DragEvent): void;
}

function cover(src: string | null | undefined): HTMLElement {
  const box = el('div', { className: 'db-card-cover' });
  box.setAttribute('aria-hidden', 'true');
  if (src) box.append(el('img', { src, alt: '', loading: 'lazy' }));
  else box.dataset.empty = 'true';
  return box;
}

/** The values the card shows: shown properties that hold something. */
function values(row: DatabaseRow, shown: readonly Property[]): HTMLElement {
  const box = el('div', { className: 'db-card-values' });
  // A relation's chip opens what it links, not the card.
  box.addEventListener('click', openChip);
  for (const property of shown) {
    const value = valueOf(row, property);
    if (value === undefined && property.type !== 'checkbox') continue;
    if (property.type === 'checkbox' && value !== true) continue;
    const { nodes, words } = cellOf(property, value);
    const item = el('span', { className: 'db-card-value' }, ...nodes);
    item.title = `${property.name}: ${words}`;
    item.dataset.type = property.type;
    if (property.type === 'checkbox') item.append(property.name);
    box.append(item);
  }
  return box;
}

/** A card for `row` at `ref`, as a list item. */
export function cardElement(
  row: DatabaseRow,
  ref: CardRef,
  look: CardLook,
  hooks: CardHooks,
): HTMLLIElement {
  const card = el('li', { className: 'db-card' });
  card.dataset.row = row.id;
  card.dataset.focusKey = cardKey(ref);
  const title = el('button', { type: 'button', className: 'db-card-open' });
  const words = row.title || 'Untitled';
  title.append(el('span', { className: 'db-card-title', textContent: words }));
  prependIcon(title, look.icon(row.id));
  title.dataset.empty = String(!row.title);
  title.dataset.focusKey = cardKey(ref);
  title.setAttribute('aria-describedby', look.hint);
  title.addEventListener('click', (event) =>
    hooks.open(ref, event.detail === 0),
  );
  title.addEventListener('keydown', (event) => hooks.keydown(ref, event));
  const more = iconButton('more', `Actions for ${words}`, 'Shift+F10');
  more.classList.add('quiet', 'db-card-more');
  // Shift+F10 opens it from the title, so Tab goes card to card.
  more.tabIndex = -1;
  more.addEventListener('click', () => hooks.menu(ref, more));
  if (look.cover) card.append(cover(look.cover(row.id)));
  card.append(title, values(row, look.shown), more);
  if (look.movable) {
    card.draggable = true;
    card.addEventListener('dragstart', (event) =>
      hooks.dragStart(ref, card, event),
    );
  }
  return card;
}
