import type { AppMenuEntry } from '../../app-menu/channels.ts';
import { el } from '../dom.ts';
import { dialogOpen } from '../modal.ts';

/** How the menu reads the app menu from main and runs its items there. */
export interface AppMenuSource {
  appMenu(): Promise<AppMenuEntry[]>;
  onAppMenuChange(listener: (entries: AppMenuEntry[]) => void): () => void;
  runMenuItem(id: string): void;
}

/** What the window says about an item now, over what main described. */
export interface ItemState {
  label?: string;
  enabled?: boolean;
}

export interface AppMenuOptions {
  /** The title bar's menu button, which opens and closes the menu. */
  button: HTMLButtonElement;
  source: AppMenuSource;
  /** Words or a state that follow the window (Hide or Show sidebar). */
  itemState?: (id: string) => ItemState | undefined;
  /**
   * Runs item `id` in the window instead of main, once focus is back;
   * says whether it did (Undo in a page, which keeps its own history).
   */
  runHere?: (id: string) => boolean;
}

export interface AppMenu {
  readonly isOpen: boolean;
  open(): void;
  /** Closes every level; `returnFocus` puts the keyboard back where it was. */
  close(returnFocus: boolean): void;
  /** Closes the menu and stops listening to the window and main. */
  dispose(): void;
}

/** One open level: the top menu, or a submenu with the item that opened it. */
interface Level {
  panel: HTMLElement;
  items: HTMLElement[];
  /** The entry each of `items` shows. */
  listed: Exclude<AppMenuEntry, { kind: 'separator' }>[];
  opener?: HTMLElement;
}

/**
 * The app menu drawn under the title bar's menu button (#921): the items of
 * main's application menu, with Edit, View and Window as submenus that open
 * to the side. Arrow keys move and open, Enter or Space chooses, a letter
 * jumps to the next item starting with it, Escape or Left steps back out,
 * and Tab, a click elsewhere or the window losing focus closes it. Alt on
 * its own and F10 open it, as they open a menu bar on Windows. An item runs
 * in main once focus is back where it was, so Copy copies what was
 * selected and Undo undoes in the field the user was in.
 */
export function createAppMenu(options: AppMenuOptions): AppMenu {
  return new AppMenuView(options);
}

type MenuItemEntry = Level['listed'][number];

class AppMenuView implements AppMenu {
  readonly #button: HTMLButtonElement;
  readonly #source: AppMenuSource;
  readonly #itemState: AppMenuOptions['itemState'];
  readonly #runHere: AppMenuOptions['runHere'];
  #entries: AppMenuEntry[] = [];
  readonly #levels: Level[] = [];
  /** Where focus was before the menu opened, to give it back. */
  #previous: HTMLElement | undefined;
  readonly #listening = new AbortController();
  readonly #stopChanges: () => void;

  constructor({ button, source, itemState, runHere }: AppMenuOptions) {
    this.#button = button;
    this.#source = source;
    this.#itemState = itemState;
    this.#runHere = runHere;
    const { signal } = this.#listening;
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    source.appMenu().then(
      (next) => {
        if (!signal.aborted) this.#entries = next;
      },
      // The button opens nothing until main sends the menu again.
      (error: unknown) => console.warn('[app menu] could not load', error),
    );
    this.#stopChanges = source.onAppMenuChange((next) => {
      this.#entries = next;
      // An open menu would show items that are gone; reopen it as it is now.
      if (this.isOpen) {
        this.close(false);
        this.open();
      }
    });
    this.#listen(signal);
  }

  get isOpen(): boolean {
    return this.#levels.length > 0;
  }

  open(): void {
    if (this.isOpen || this.#entries.length === 0) return;
    const active = document.activeElement;
    this.#previous =
      active instanceof HTMLElement && active !== document.body
        ? active
        : undefined;
    const level = this.#panelFor(this.#entries, 'Menu');
    level.panel.id = 'app-menu';
    this.#button.setAttribute('aria-controls', level.panel.id);
    document.body.append(level.panel);
    this.#levels.push(level);
    const rect = this.#button.getBoundingClientRect();
    place(level.panel, rect.left, rect.bottom + 4);
    this.#button.setAttribute('aria-expanded', 'true');
    focusItem(level, 0);
  }

  close(returnFocus: boolean): void {
    if (!this.isOpen) return;
    const hadFocus = this.#levels.some((level) =>
      level.panel.contains(document.activeElement),
    );
    this.#closeFrom(0);
    this.#button.setAttribute('aria-expanded', 'false');
    // Focus that left with the menu goes back where it was, not to the page.
    if (returnFocus || hadFocus) this.#restoreFocus();
  }

  dispose(): void {
    this.#listening.abort();
    this.#stopChanges();
    this.#closeFrom(0);
  }

  #listen(signal: AbortSignal): void {
    const button = this.#button;
    button.addEventListener(
      'click',
      () => (this.isOpen ? this.close(true) : this.open()),
      { signal },
    );
    // A click leaves focus where it was, as on a menu bar, so Edit's items
    // act on what was selected and the menu gives focus back there.
    button.addEventListener('mousedown', (event) => event.preventDefault(), {
      signal,
    });
    button.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'ArrowDown' || this.isOpen) return;
        event.preventDefault();
        this.open();
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target as Node;
        if (!this.isOpen || button.contains(target)) return;
        if (this.#levels.some((level) => level.panel.contains(target))) return;
        this.close(false);
      },
      { capture: true, signal },
    );
    // As a system menu does: switching apps closes it.
    window.addEventListener('blur', () => this.close(false), { signal });
    watchMenuKeys(
      {
        open: () => this.open(),
        close: () => this.close(false),
        isOpen: () => this.isOpen,
      },
      signal,
    );
  }

  #panelFor(list: AppMenuEntry[], label: string): Level {
    const panel = el('div', { className: 'menu app-menu' });
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', label);
    const items: HTMLElement[] = [];
    const listed: MenuItemEntry[] = [];
    for (const entry of list) {
      if (entry.kind === 'separator') {
        const line = el('div', { className: 'menu-separator' });
        line.setAttribute('role', 'separator');
        panel.append(line);
        continue;
      }
      const item = itemElement(entry, this.#itemState?.(entry.id));
      item.addEventListener('click', () => this.#choose(entry, item));
      // Only a pointer that moves picks an item: one resting where the menu
      // opens under it must not take the keyboard's place.
      item.addEventListener('pointermove', (event) => {
        if (event.movementX !== 0 || event.movementY !== 0) {
          this.#hover(entry, item);
        }
      });
      items.push(item);
      listed.push(entry);
      panel.append(item);
    }
    panel.addEventListener('keydown', (event) => this.#onKey(event));
    return { panel, items, listed };
  }

  #openSub(
    entry: Extract<AppMenuEntry, { kind: 'submenu' }>,
    item: HTMLElement,
    focus: boolean,
  ): void {
    const depth = this.#levelOf(item);
    if (depth < 0) return;
    this.#closeFrom(depth + 1);
    const level = { ...this.#panelFor(entry.items, entry.label), opener: item };
    level.panel.classList.add('app-submenu');
    // The panel sits in the body, so screen readers learn whose it is here.
    level.panel.id = `app-menu-${entry.id}`;
    item.setAttribute('aria-controls', level.panel.id);
    document.body.append(level.panel);
    this.#levels.push(level);
    item.setAttribute('aria-expanded', 'true');
    const parent = this.#levels[depth]!.panel.getBoundingClientRect();
    const at = item.getBoundingClientRect();
    place(level.panel, parent.right - 4, at.top - 5, parent.left);
    if (focus) focusItem(level, 0);
  }

  /** Closes the levels from `depth` on. */
  #closeFrom(depth: number): void {
    while (this.#levels.length > depth) {
      const level = this.#levels.pop()!;
      level.opener?.setAttribute('aria-expanded', 'false');
      level.panel.remove();
    }
  }

  #restoreFocus(): void {
    if (this.#previous?.isConnected) this.#previous.focus();
    else this.#button.focus();
  }

  #choose(entry: MenuItemEntry, item: HTMLElement): void {
    if (entry.kind === 'submenu') {
      this.#openSub(entry, item, true);
      return;
    }
    if (item.getAttribute('aria-disabled') === 'true') return;
    this.#closeFrom(0);
    this.#button.setAttribute('aria-expanded', 'false');
    this.#restoreFocus();
    if (!this.#runHere?.(entry.id)) this.#source.runMenuItem(entry.id);
  }

  /** The pointer over an item: it takes focus and opens or closes submenus. */
  #hover(entry: MenuItemEntry, item: HTMLElement): void {
    const depth = this.#levelOf(item);
    if (depth < 0 || document.activeElement === item) return;
    const level = this.#levels[depth]!;
    focusItem(level, level.items.indexOf(item));
    if (entry.kind !== 'submenu') this.#closeFrom(depth + 1);
    else if (this.#levels[depth + 1]?.opener !== item) {
      this.#openSub(entry, item, false);
    }
  }

  #levelOf(item: HTMLElement): number {
    return this.#levels.findIndex((level) => level.items.includes(item));
  }

  #onKey(event: KeyboardEvent): void {
    const level = this.#levels.find((each) =>
      each.panel.contains(event.target as Node),
    );
    if (!level) return;
    const at = level.items.indexOf(event.target as HTMLElement);
    const entry = level.listed[at];
    const item = level.items[at];
    const step = MOVES[event.key];
    if (step) {
      keyed(event, () => focusItem(level, step(at, level.items.length)));
    } else if (event.key === 'ArrowRight') {
      keyed(event, () => {
        if (entry?.kind === 'submenu' && item) this.#openSub(entry, item, true);
      });
    } else if (event.key === 'ArrowLeft') {
      keyed(event, () => this.#stepOut(level));
    } else if (event.key === 'Escape') {
      keyed(event, () =>
        level === this.#levels[0] ? this.close(true) : this.#stepOut(level),
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      keyed(event, () => {
        if (entry && item) this.#choose(entry, item);
      });
    } else if (event.key === 'Tab') {
      keyed(event, () => this.close(true));
    } else if (isLetter(event)) {
      keyed(event, () => jumpTo(level, at, event.key));
    }
  }

  /** Left or Escape in a submenu: back to the item that opened it. */
  #stepOut(level: Level): void {
    const depth = this.#levels.indexOf(level);
    if (depth <= 0) return;
    const opener = level.opener;
    this.#closeFrom(depth);
    opener?.focus();
  }
}

/** Where the arrows, Home and End move from item `at` of `count`. */
const MOVES: Partial<Record<string, (at: number, count: number) => number>> = {
  ArrowDown: (at) => at + 1,
  ArrowUp: (at) => at - 1,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/** The next item after `at` whose words start with `letter`. */
function jumpTo(level: Level, at: number, letter: string): void {
  const count = level.items.length;
  const wanted = letter.toLowerCase();
  for (let step = 1; step <= count; step += 1) {
    const index = (at + step) % count;
    const text = level.items[index]!.dataset.label ?? '';
    if (text.toLowerCase().startsWith(wanted)) return focusItem(level, index);
  }
}

function itemElement(
  entry: Exclude<AppMenuEntry, { kind: 'separator' }>,
  state: ItemState | undefined,
): HTMLElement {
  const label = state?.label ?? entry.label;
  const item = el(
    'div',
    { className: 'menu-item app-menu-item', tabIndex: -1 },
    el('span', { className: 'app-menu-label', textContent: label }),
  );
  item.dataset.label = label;
  item.setAttribute('role', 'menuitem');
  if (entry.kind === 'submenu') {
    item.setAttribute('aria-haspopup', 'menu');
    item.setAttribute('aria-expanded', 'false');
    item.append(el('span', { className: 'app-menu-more', textContent: '›' }));
    item.lastElementChild?.setAttribute('aria-hidden', 'true');
    return item;
  }
  if (entry.keys) {
    item.append(el('kbd', { textContent: entry.keys }));
  }
  if (!(state?.enabled ?? entry.enabled)) {
    item.setAttribute('aria-disabled', 'true');
  }
  return item;
}

function focusItem(level: Level, index: number): void {
  const count = level.items.length;
  if (count === 0) return;
  const at = ((index % count) + count) % count;
  level.items.forEach((item, i) => (item.tabIndex = i === at ? 0 : -1));
  level.items[at]?.focus();
}

function keyed(event: KeyboardEvent, run: () => void): void {
  event.preventDefault();
  event.stopPropagation();
  run();
}

function isLetter(event: KeyboardEvent): boolean {
  return (
    event.key.length === 1 &&
    /\p{L}/u.test(event.key) &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  );
}

/**
 * Puts a menu panel at (`left`, `top`) in the window, kept inside it. A
 * submenu that would run off the right edge opens to the left of `flipTo`,
 * its parent's left edge, instead.
 */
function place(
  panel: HTMLElement,
  left: number,
  top: number,
  flipTo?: number,
): void {
  const { width, height } = panel.getBoundingClientRect();
  const room = window.innerWidth - 4;
  let x = left;
  if (x + width > room) {
    x = flipTo === undefined ? room - width : flipTo - width + 4;
  }
  const y = Math.min(top, window.innerHeight - height - 4);
  panel.style.left = `${Math.max(4, x)}px`;
  panel.style.top = `${Math.max(4, y)}px`;
}

/**
 * Alt pressed and let go on its own, with nothing typed or clicked in
 * between, and F10, open the menu as they open a menu bar on Windows; Alt
 * again closes it. Alt with another key (Alt+Left, AltGr, Alt+Shift to
 * switch layouts) does nothing here.
 */
export function watchMenuKeys(
  menu: { open(): void; close(): void; isOpen(): boolean },
  signal: AbortSignal,
): void {
  let altAlone = false;
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Alt' && !event.repeat) {
        altAlone = !event.ctrlKey && !event.metaKey && !event.shiftKey;
        return;
      }
      altAlone = false;
      if (
        event.key === 'F10' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.defaultPrevented &&
        !dialogOpen()
      ) {
        event.preventDefault();
        if (!menu.isOpen()) menu.open();
      }
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'keyup',
    (event) => {
      if (event.key !== 'Alt' || !altAlone) return;
      altAlone = false;
      if (dialogOpen()) return;
      event.preventDefault();
      if (menu.isOpen()) menu.close();
      else menu.open();
    },
    { capture: true, signal },
  );
  const forget = () => (altAlone = false);
  document.addEventListener('pointerdown', forget, { capture: true, signal });
  window.addEventListener('blur', forget, { signal });
}
