/** One entry in a menu. */
export interface MenuChoice {
  label: string;
  /** The heading shown above this entry, for the first entry of a group. */
  group?: string;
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
}

/**
 * A button that opens a menu (New page from a template, the project
 * switcher). Arrow keys move, Enter or a click chooses, Escape, Tab or a
 * click elsewhere closes it. Choices with `checked` are radio items.
 */
export function createMenuButton<C extends MenuChoice>({
  button,
  menu,
  choices,
  choose,
}: MenuButtonOptions<C>) {
  let items: HTMLElement[] = [];
  let listed: C[] = [];

  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  const isOpen = () => !menu.hidden;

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
    button.setAttribute('aria-expanded', 'true');
    focusItem(focus === 'first' ? 0 : items.length - 1);
  }

  function close(returnFocus: boolean): void {
    if (!isOpen()) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    menu.replaceChildren();
    items = [];
    if (returnFocus) button.focus();
  }

  function pick(index: number): void {
    const choice = listed[index];
    close(false);
    if (choice) choose(choice);
  }

  button.addEventListener('click', () => {
    if (isOpen()) close(true);
    else open();
  });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? 'first' : 'last');
    }
  });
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
  document.addEventListener('pointerdown', (event) => {
    const target = event.target as Node;
    if (isOpen() && !menu.contains(target) && !button.contains(target)) {
      close(false);
    }
  });

  return {
    get isOpen() {
      return isOpen();
    },
    close: () => close(false),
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
