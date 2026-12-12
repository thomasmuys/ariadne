import { inside, placeMenu as placeUnder } from './picker/place.ts';

/** One entry in a menu. */
export interface MenuChoice {
  label: string;
  /** The heading shown above this entry, for the first entry of a group. */
  group?: string;
  /** Draws a line before this entry, which ends the group above it. */
  separator?: boolean;
  /** For a menu of options with one chosen: whether this one is. */
  checked?: boolean;
}

export interface MenuButtonOptions<C extends MenuChoice> {
  /** The button that opens the menu. */
  button: HTMLButtonElement;
  /** The menu element, a sibling the menu fills and shows. */
  menu: HTMLElement;
  /** The choices, read each time the menu opens. */
  choices: () => C[];
  choose: (choice: C) => void;
  /** Adds live details before placement and returns their cleanup. */
  opened?: () => () => void;
  /** The menu's name for screen readers, such as "Move to". */
  label?: string;
  /**
   * Opens the menu over every view (a popover) under its button, or above
   * it when there is more room there, kept inside the window. Use it where
   * a menu hung under its button would run past the window or a panel's
   * edge. It closes when what holds the button scrolls or the window
   * resizes, so it never floats away from the button.
   */
  floating?: boolean;
  /**
   * For a floating menu: the panel whose right edge it never runs past,
   * such as the reader it acts on.
   */
  within?: () => Element | null;
}

export interface MenuOptions<C extends MenuChoice> {
  /** The menu element, which the menu fills and shows. */
  menu: HTMLElement;
  /** The choices, read each time the menu opens. */
  choices: () => C[];
  choose: (choice: C) => void;
  /** The element the menu was opened from, if any; focus returns to it. */
  opener: () => HTMLElement | undefined;
  /** Runs after the menu closed, however it closed. */
  closed?: () => void;
}

/** A menu that one or more elements open (see `createMenuButton`). */
export interface Menu {
  readonly isOpen: boolean;
  open(focus?: 'first' | 'last'): void;
  /** Closes the menu; `returnFocus` puts the keyboard back on its opener. */
  close(returnFocus: boolean): void;
}

/**
 * A menu of choices: arrow keys, Home and End move, Enter, Space or a click
 * chooses, Escape, Tab or a click elsewhere closes it. Choices with
 * `checked` are radio items. Whoever opens it says where it came from.
 */
export function createMenu<C extends MenuChoice>({
  menu,
  choices,
  choose,
  opener,
  closed,
}: MenuOptions<C>): Menu {
  let items: HTMLElement[] = [];
  let listed: C[] = [];

  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  const isOpen = () => !menu.hidden;

  /**
   * A press elsewhere closes it. Listened for only while it is open: a
   * listener kept on the document would keep every menu a view ever made,
   * and what its choices read, after the view is gone (#1087).
   */
  function pressOutside(event: PointerEvent): void {
    const target = event.target as Node;
    if (isOpen() && !menu.contains(target) && !opener()?.contains(target)) {
      close(false);
    }
  }

  function focusItem(index: number): void {
    const count = items.length;
    if (count === 0) return;
    const at = ((index % count) + count) % count;
    items.forEach((item, i) => (item.tabIndex = i === at ? 0 : -1));
    items[at]?.focus();
  }

  function open(focus: 'first' | 'last' = 'first'): void {
    listed = choices();
    items = [];
    const children: HTMLElement[] = [];
    // Items after a heading sit in a group named by it, for screen readers.
    let group: HTMLElement | undefined;
    listed.forEach((choice, index) => {
      if (choice.separator) {
        children.push(separatorElement());
        group = undefined;
      }
      if (choice.group) {
        group = groupElement(`${menu.id || 'menu'}-group-${index}`, choice);
        children.push(group);
      }
      const item = itemElement(choice);
      item.addEventListener('click', () => pick(index));
      items.push(item);
      if (group) group.append(item);
      else children.push(item);
    });
    menu.replaceChildren(...children);
    menu.hidden = false;
    document.addEventListener('pointerdown', pressOutside);
    opener()?.setAttribute('aria-expanded', 'true');
    focusItem(focus === 'first' ? 0 : items.length - 1);
  }

  function close(returnFocus: boolean): void {
    if (!isOpen()) return;
    // It fades out whole (styles/motion.css), so its item gives up the keys.
    const active = document.activeElement;
    if (active instanceof HTMLElement && menu.contains(active)) active.blur();
    menu.hidden = true;
    document.removeEventListener('pointerdown', pressOutside);
    const from = opener();
    from?.setAttribute('aria-expanded', 'false');
    // The items stay, inert, until the next open replaces them.
    items = [];
    if (returnFocus) from?.focus();
    closed?.();
  }

  function pick(index: number): void {
    const choice = listed[index];
    close(false);
    if (choice) choose(choice);
  }

  menu.addEventListener('keydown', (event) => {
    const at = items.indexOf(document.activeElement as HTMLElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        return focusItem(at + 1);
      case 'ArrowUp':
        event.preventDefault();
        return focusItem(at - 1);
      case 'Home':
        event.preventDefault();
        return focusItem(0);
      case 'End':
        event.preventDefault();
        return focusItem(items.length - 1);
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (at >= 0) pick(at);
        return;
      case 'Escape':
        event.preventDefault();
        return close(true);
      case 'Tab':
        return close(false);
    }
  });
  // The pointer over an item gives it the keys, as in the app menu, so the
  // highlight (`--selected`, styles/base.css) marks one item, never two.
  // Only a pointer that moved, while the menu has the keys: one resting where
  // the menu opened, or a field that took the keys, keeps them.
  menu.addEventListener('pointermove', (event) => {
    if (event.movementX === 0 && event.movementY === 0) return;
    if (!menu.contains(document.activeElement)) return;
    const at = items.indexOf(event.target as HTMLElement);
    if (at >= 0 && document.activeElement !== items[at]) focusItem(at);
  });

  return {
    get isOpen() {
      return isOpen();
    },
    open,
    close,
  };
}

/**
 * Puts a fixed menu beside `anchor`, or at the pointer for a right-click,
 * kept inside the window. Call it after the menu opened, so it has a size.
 */
export function placeMenu(
  menu: HTMLElement,
  anchor: Element,
  at?: MouseEvent,
): void {
  const box = anchor.getBoundingClientRect();
  const left = at ? at.clientX : box.right + 6;
  const top = at ? at.clientY : box.top;
  const right = innerWidth - menu.offsetWidth - 8;
  const bottom = innerHeight - menu.offsetHeight - 8;
  menu.style.left = `${Math.max(4, Math.min(left, right))}px`;
  menu.style.top = `${Math.max(4, Math.min(top, bottom))}px`;
}

/**
 * A button that opens a menu (New page from a template). Down or Up on the
 * button opens it on the first or last choice; see `createMenu`.
 */
export function createMenuButton<C extends MenuChoice>({
  button,
  menu: element,
  choices,
  choose,
  label,
  opened,
  floating = false,
  within,
}: MenuButtonOptions<C>) {
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  if (label) element.setAttribute('aria-label', label);
  const float = floating ? floatOver(element, button, within) : undefined;
  let cleanup: (() => void) | undefined;
  const menu = createMenu({
    menu: element,
    choices,
    choose,
    opener: () => button,
    closed: () => {
      cleanup?.();
      cleanup = undefined;
      float?.hide();
    },
  });
  float?.closeWith(() => menu.close(false));

  function open(focus: 'first' | 'last'): void {
    float?.show();
    cleanup?.();
    menu.open(focus);
    cleanup = opened?.();
    float?.place();
  }

  button.addEventListener('click', () => {
    if (menu.isOpen) menu.close(true);
    else open('first');
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 'first' : 'last');
    }
  });

  return {
    get isOpen() {
      return menu.isOpen;
    },
    close: () => menu.close(false),
  };
}

/**
 * Shows `menu` in the top layer, placed under `button` (or above it) inside
 * the window, as the app's dropdowns are (`picker/place.ts`). While it is
 * open, a scroll of what holds the button or a resize closes it.
 */
function floatOver(
  menu: HTMLElement,
  button: HTMLElement,
  within?: () => Element | null,
) {
  menu.popover = 'manual';
  menu.classList.add('menu-floating');
  let close = () => undefined as void;
  let shown = false;
  // A redraw that took the button out (a new conversation in the reader)
  // closes it at the next scroll anywhere, so nothing holds the old view.
  const scrolled = (event: Event) => {
    const target = event.target;
    if (
      !button.isConnected ||
      target === document ||
      (target instanceof Node && target.contains(button))
    )
      close();
  };
  const resized = () => close();
  return {
    closeWith(run: () => void) {
      close = run;
    },
    show() {
      // Before the menu opens, so its first item can take the keys.
      if (!shown) menu.showPopover();
      shown = true;
      document.addEventListener('scroll', scrolled, true);
      window.addEventListener('resize', resized);
    },
    place() {
      // Measured at the height its sheet allows, then given the room on
      // the side it opens to (`--menu-room`, styles/base.css).
      menu.style.removeProperty('--menu-room');
      const { left, top, maxHeight } = placeUnder(
        button.getBoundingClientRect(),
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: innerWidth, height: innerHeight },
      );
      const panel = within?.()?.getBoundingClientRect();
      menu.style.left = `${panel ? inside(left, menu.offsetWidth, panel) : left}px`;
      menu.style.top = `${top}px`;
      menu.style.setProperty('--menu-room', `${maxHeight}px`);
      // Shorter now, so the item that has the keys (the last, for Up)
      // must still show.
      const active = document.activeElement;
      if (active instanceof HTMLElement && menu.contains(active))
        active.scrollIntoView({ block: 'nearest' });
    },
    hide() {
      document.removeEventListener('scroll', scrolled, true);
      window.removeEventListener('resize', resized);
      if (shown) menu.hidePopover();
      shown = false;
    },
  };
}

/** A group of items, named by the heading it starts with. */
function groupElement(id: string, choice: MenuChoice): HTMLElement {
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  const heading = document.createElement('div');
  heading.className = 'menu-group';
  heading.id = id;
  heading.textContent = choice.group ?? '';
  group.setAttribute('aria-labelledby', heading.id);
  group.append(heading);
  return group;
}

/** A line between two parts of a menu. */
function separatorElement(): HTMLElement {
  const line = document.createElement('div');
  line.className = 'menu-separator';
  line.setAttribute('role', 'separator');
  return line;
}

/** One item, a radio item when the menu marks the chosen one. */
function itemElement(choice: MenuChoice): HTMLElement {
  const item = document.createElement('div');
  item.className = 'menu-item';
  if (choice.checked === undefined) {
    item.setAttribute('role', 'menuitem');
  } else {
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', String(choice.checked));
  }
  item.tabIndex = -1;
  item.textContent = choice.label;
  return item;
}
