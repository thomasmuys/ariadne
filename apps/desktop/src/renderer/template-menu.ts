import {
  STARTER_TEMPLATES,
  type Page,
  type TemplateRef,
} from '@ariadne/contracts';

/** One entry in the New page menu. `template` is absent for an empty page. */
export interface TemplateChoice {
  label: string;
  template?: TemplateRef;
  /** The heading shown above this entry, for the first entry of a group. */
  group?: string;
}

/**
 * What the New page menu offers: an empty page, the user's own templates by
 * title, then the starters.
 */
export function templateChoices(pages: readonly Page[]): TemplateChoice[] {
  const own = pages
    .filter((page) => page.isTemplate)
    .sort((a, b) =>
      (a.title || 'Untitled').localeCompare(b.title || 'Untitled'),
    )
    .map((page): TemplateChoice => ({
      label: page.title || 'Untitled',
      template: { kind: 'page', id: page.id },
    }));
  const starters = STARTER_TEMPLATES.map((starter): TemplateChoice => ({
    label: starter.title,
    template: { kind: 'starter', id: starter.id },
  }));
  if (own[0]) own[0] = { ...own[0], group: 'Your templates' };
  if (starters[0]) starters[0] = { ...starters[0], group: 'Starters' };
  return [{ label: 'Empty page' }, ...own, ...starters];
}

export interface TemplateMenuOptions {
  /** The button that opens the menu. */
  button: HTMLButtonElement;
  /** The menu element, a sibling the menu fills and shows. */
  menu: HTMLElement;
  /** The choices, read each time the menu opens. */
  choices: () => TemplateChoice[];
  choose: (choice: TemplateChoice) => void;
}

/**
 * A menu button for New page. Arrow keys move, Enter or a click chooses,
 * Escape, Tab or a click elsewhere closes it.
 */
export function createTemplateMenu({
  button,
  menu,
  choices,
  choose,
}: TemplateMenuOptions) {
  let items: HTMLElement[] = [];
  let listed: TemplateChoice[] = [];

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
        group = document.createElement('div');
        group.setAttribute('role', 'group');
        const heading = document.createElement('div');
        heading.className = 'menu-group';
        heading.id = `template-group-${index}`;
        heading.textContent = choice.group;
        group.setAttribute('aria-labelledby', heading.id);
        group.append(heading);
        children.push(group);
      }
      const item = document.createElement('div');
      item.className = 'menu-item';
      item.setAttribute('role', 'menuitem');
      item.tabIndex = -1;
      item.textContent = choice.label;
      item.dataset.index = String(index);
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
