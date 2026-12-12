import { el } from '../../dom.ts';
import { createMenu, placeMenu, type MenuChoice } from '../../menu-button.ts';

/*
 * The menu of a card or group (#909), opened from its more button, Shift+
 * F10 or Ctrl+K: one menu for the whole view, beside whatever opened it,
 * over the view in the window's top layer.
 */

export interface CardMenuChoice extends MenuChoice {
  run(): void;
}

export class CardMenu {
  readonly element = el('div', {
    className: 'menu menu-floating db-card-menu',
  });
  #menu;
  #opener: HTMLElement | undefined;
  #choices: CardMenuChoice[] = [];

  constructor(
    /** Runs once the menu closed: draws what waited for it. */
    closed: () => void,
  ) {
    this.element.popover = 'manual';
    this.element.setAttribute('aria-label', 'Card');
    this.#menu = createMenu<CardMenuChoice>({
      menu: this.element,
      choices: () => this.#choices,
      choose: (choice) => choice.run(),
      opener: () =>
        this.#opener?.isConnected === true ? this.#opener : undefined,
      closed: () => {
        if (this.element.isConnected) this.element.hidePopover();
        closed();
      },
    });
  }

  get isOpen(): boolean {
    return this.#menu.isOpen;
  }

  /** Opens `choices` beside `opener`, named `label`. */
  open(opener: HTMLElement, label: string, choices: CardMenuChoice[]): void {
    this.#menu.close(false);
    if (choices.length === 0) return;
    this.#opener = opener;
    this.#choices = choices;
    this.element.setAttribute('aria-label', label);
    this.element.showPopover();
    this.#menu.open();
    placeMenu(this.element, opener);
  }

  close(): void {
    this.#menu.close(false);
  }
}
