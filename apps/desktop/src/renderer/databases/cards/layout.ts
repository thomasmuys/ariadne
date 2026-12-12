import type { DatabaseRow, DatabaseViewSettings } from '@ariadne/contracts';
import type { CardHooks, CardLook } from './card.ts';
import type { CardDrag, Dragged, DropTarget } from './card-drag.ts';
import type { CardGroup, CardGroups } from './card-groups.ts';
import type { GroupHeadHooks } from './group-head.ts';

/* What the board, list and gallery draw from, and how they answer (#909). */

/** The rows a view shows, and what to say when it shows none. */
export interface ShownRows {
  rows: readonly DatabaseRow[];
  /** Filters or search leave some rows out. */
  narrowed: boolean;
  connected: boolean;
  loaded: boolean;
}

export interface CardsModel {
  settings: DatabaseViewSettings;
  groups: CardGroups;
  /** Every row shown, in the view's order: the gallery's. */
  rows: readonly DatabaseRow[];
  look: CardLook;
}

/** What the layouts call back, kept in one place by the cards. */
export interface LayoutHooks {
  card: CardHooks;
  head(lane: string): GroupHeadHooks;
  drag: CardDrag;
  /** Whether `dragged` may land in `target`. */
  accepts(dragged: Dragged, target: DropTarget): boolean;
  dropped(dragged: Dragged, target: DropTarget): void;
}

export interface CardLayout {
  readonly element: HTMLElement;
  draw(model: CardsModel): void;
  /** Draws the card or head with focus key `key`, scrolled into view. */
  reveal(key: string): HTMLElement | undefined;
  /** How many cards a row of the gallery holds; 1 elsewhere. */
  readonly across: number;
  dispose(): void;
}

/** A group head's focus key. */
export const headKey = (lane: string, group: CardGroup): string =>
  `head|${lane}|${group.key}`;
