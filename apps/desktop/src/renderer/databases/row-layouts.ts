import type {
  DatabaseLayout,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import {
  DatabaseCards,
  type CardsInput,
  type DatabaseCardsOptions,
} from './cards/database-cards.ts';
import { DatabaseDates } from './dates/database-dates.ts';

/*
 * The layouts a database view shows besides its table: the board, list
 * and gallery (#909), and the calendar and timeline (#910). The table asks
 * for one of them by the view's layout, and the commands reach each kind
 * through `cards` and `dates` while it shows.
 */

const isDates = (layout: DatabaseLayout) =>
  layout === 'calendar' || layout === 'timeline';

export class RowLayouts {
  #cards: DatabaseCards;
  #dates: DatabaseDates;
  #layout: DatabaseLayout = 'table';

  constructor(options: DatabaseCardsOptions) {
    this.#cards = new DatabaseCards(options);
    this.#dates = new DatabaseDates(options);
  }

  get elements(): HTMLElement[] {
    return [this.#cards.element, this.#dates.element];
  }

  /** The board, list or gallery, while one shows. */
  get cards(): DatabaseCards | undefined {
    return this.shown && !isDates(this.#layout) ? this.#cards : undefined;
  }

  /** The calendar or timeline, while one shows. */
  get dates(): DatabaseDates | undefined {
    return isDates(this.#layout) ? this.#dates : undefined;
  }

  /** Whether one of them shows rather than the table. */
  get shown(): boolean {
    return this.#layout !== 'table';
  }

  /** A drag or menu is under way: redraws wait for it. */
  get busy(): boolean {
    return this.#cards.busy || this.#dates.busy;
  }

  /** Database `id` shows now. */
  show(id: string | undefined): void {
    this.#cards.show(id);
    this.#dates.show();
  }

  /** Closes their menus. */
  close(): void {
    this.#cards.close();
    this.#dates.close();
  }

  /** The view's layout now; the table needs none of them. */
  laidOut(layout: DatabaseLayout): void {
    this.#layout = layout;
    const dates = isDates(layout);
    this.#cards.element.hidden = !this.shown || dates;
    this.#dates.element.hidden = !dates;
    if (!this.cards) this.#cards.hide();
    if (!dates) this.#dates.hide();
  }

  draw(input: CardsInput): void {
    if (isDates(this.#layout)) this.#dates.draw(input);
    else this.#cards.draw(input);
  }

  /** Puts the keyboard on row `id`, or the first one. */
  focus(id?: string): void {
    if (isDates(this.#layout)) this.#dates.focus(id);
    else this.#cards.focus(id);
  }

  /** Stores `values` on a row just added, so it shows where it was added. */
  store(rowId: string, values: readonly [Property, PropertyValue][]): void {
    this.#cards.store(rowId, values);
  }
}
