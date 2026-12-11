import { DatabaseViewName, type DatabaseView } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { iconButton } from '../../icons.ts';
import { openPopover, type OpenPopover } from '../popover.ts';

/*
 * The tabs of a database's views (#997), in the toolbar row above its
 * rows: one per view, the one shown selected, + to add one. A view's menu
 * (the … after the tabs, Shift+F10 on a tab, or a right click) renames,
 * duplicates, moves and deletes it; a double click or F2 renames in place.
 * Left and Right show the next view; Ctrl+Shift+Page Up and Page Down move
 * the view shown.
 */

export interface ViewTabsOptions {
  views(): readonly DatabaseView[];
  current(): DatabaseView | undefined;
  connected(): boolean;
  choose(id: string): void;
  create(): void;
  rename(id: string, name: string): Promise<void>;
  duplicate(id: string): void;
  move(id: string, step: -1 | 1): void;
  remove(id: string): void;
}

const MOVE_HINT = 'Ctrl+Shift+Page Up or Page Down moves it';

/** Where Left, Right, Home and End go from tab `at` of `count`. */
const ARROWS: Record<string, (at: number, count: number) => number> = {
  ArrowLeft: (at) => at - 1,
  ArrowRight: (at) => at + 1,
  Home: () => 0,
  End: (_at, count) => count - 1,
};

/** A menu item that says why when it can't run. */
function menuItem(text: string, run: () => void, why?: string) {
  const item = button(
    text,
    () => {
      if (item.getAttribute('aria-disabled') !== 'true') run();
    },
    { className: 'menu-item property-menu-item' },
  );
  item.setAttribute('role', 'menuitem');
  if (why) {
    item.setAttribute('aria-disabled', 'true');
    item.title = why;
  }
  return item;
}

export class ViewTabs {
  readonly element: HTMLElement;
  #options: ViewTabsOptions;
  #tabs = el('div', { className: 'saved-view-tabs db-view-tabs' });
  #more = iconButton('more', 'View options');
  #drawn = '';
  #renaming: string | undefined;
  #menu: OpenPopover | undefined;

  constructor(options: ViewTabsOptions) {
    this.#options = options;
    this.#tabs.setAttribute('role', 'tablist');
    this.#tabs.setAttribute('aria-label', 'Views');
    const add = iconButton('plus', 'New view');
    add.classList.add('quiet');
    add.addEventListener('click', () => {
      if (options.connected()) options.create();
    });
    this.#more.classList.add('quiet');
    this.#more.setAttribute('aria-haspopup', 'menu');
    this.#more.setAttribute('aria-expanded', 'false');
    this.#more.addEventListener('click', () => this.openMenu());
    this.#tabs.addEventListener('keydown', (event) => this.#onKey(event));
    this.element = el(
      'div',
      { className: 'db-view-tab-row' },
      this.#tabs,
      this.#more,
      add,
    );
  }

  /** Whether a rename field or the menu is open. */
  get busy(): boolean {
    return this.#renaming !== undefined || this.#menu !== undefined;
  }

  /** Puts the keyboard on the view shown's tab. */
  focus(): void {
    this.#tabs.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }

  /** Turns view `id`'s tab into a field to rename it. */
  startRename(id: string): void {
    const view = this.#options.views().find((v) => v.id === id);
    if (!view || !this.#options.connected()) return;
    this.#menu?.close();
    this.#renaming = id;
    this.#draw(true);
    const field = this.#tabs.querySelector<HTMLInputElement>('.db-view-rename');
    field?.focus();
    field?.select();
  }

  draw(): void {
    this.#draw(false);
  }

  /** Opens the view shown's menu under the … button. */
  openMenu(): void {
    const view = this.#options.current();
    if (!view || this.#menu) return;
    const panel = this.#menuPanel(view);
    this.#more.setAttribute('aria-expanded', 'true');
    const mine = openPopover(this.#more, panel, () => {
      this.#more.setAttribute('aria-expanded', 'false');
      if (this.#menu === mine) this.#menu = undefined;
    });
    this.#menu = mine;
    panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }

  #menuPanel(view: DatabaseView): HTMLElement {
    const { views: all, connected, duplicate, move, remove } = this.#options;
    const views = all();
    const at = views.findIndex((v) => v.id === view.id);
    const offline = connected() ? undefined : 'Waiting for Ariadne.';
    const then = (run: () => void) => () => {
      this.#menu?.close(true);
      run();
    };
    const panel = el(
      'div',
      { className: 'property-menu-actions db-view-menu' },
      menuItem('Rename', () => this.startRename(view.id), offline),
      menuItem(
        'Duplicate',
        then(() => duplicate(view.id)),
        offline,
      ),
      menuItem(
        'Move left',
        then(() => move(view.id, -1)),
        offline ?? (at <= 0 ? 'It is first already.' : undefined),
      ),
      menuItem(
        'Move right',
        then(() => move(view.id, 1)),
        offline ?? (at >= views.length - 1 ? 'It is last already.' : undefined),
      ),
      menuItem(
        'Delete',
        then(() => remove(view.id)),
        offline ??
          (views.length === 1
            ? 'A database keeps at least one view.'
            : undefined),
      ),
    );
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', `${view.name}: view`);
    panel.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step === undefined) return;
      event.preventDefault();
      const items = [
        ...panel.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ];
      const i = items.findIndex((item) => item === document.activeElement);
      items[(i + step + items.length) % items.length]?.focus();
    });
    return panel;
  }

  #tab(view: DatabaseView, selected: boolean): HTMLButtonElement {
    const item = button(view.name, () => this.#options.choose(view.id), {
      className: 'saved-view',
    });
    item.setAttribute('role', 'tab');
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    item.title = selected
      ? `${view.name}. Double-click or F2 renames it; ${MOVE_HINT}.`
      : view.name;
    item.dataset.id = view.id;
    item.addEventListener('dblclick', () => this.startRename(view.id));
    item.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      this.#options.choose(view.id);
      this.openMenu();
    });
    return item;
  }

  /** The keys on a tab that change the view rather than move between tabs. */
  #onViewKey(event: KeyboardEvent, id: string): boolean {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && /^Page(Up|Down)$/.test(event.key)) {
      if (this.#options.connected()) {
        this.#options.move(id, event.key === 'PageUp' ? -1 : 1);
      }
      return true;
    }
    if (event.key === 'F2') {
      this.startRename(id);
      return true;
    }
    if (
      event.key === 'ContextMenu' ||
      (event.shiftKey && event.key === 'F10')
    ) {
      this.openMenu();
      return true;
    }
    return false;
  }

  #onKey(event: KeyboardEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.getAttribute('role') !== 'tab') return;
    if (this.#onViewKey(event, target.dataset.id ?? '')) {
      event.preventDefault();
      return;
    }
    const arrow = ARROWS[event.key];
    if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const all = [
      ...this.#tabs.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ];
    const next = arrow(all.indexOf(target as HTMLButtonElement), all.length);
    const to = all[(next + all.length) % all.length]?.dataset.id;
    if (!to) return;
    this.#options.choose(to);
    this.focus();
  }

  #renameField(view: DatabaseView): HTMLElement {
    const field = el('input', {
      className: 'field small db-view-rename',
      type: 'text',
      value: view.name,
      maxLength: 60,
    });
    field.setAttribute('aria-label', 'View name');
    const problem = el('span', { className: 'property-problem' });
    problem.setAttribute('role', 'alert');
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      const parsed = DatabaseViewName.safeParse(field.value);
      if (save && !parsed.success) {
        problem.textContent = 'Give the view a name.';
        field.focus();
        return;
      }
      done = true;
      const hadFocus = field === document.activeElement;
      this.#renaming = undefined;
      this.#draw(true);
      if (hadFocus) this.focus();
      if (!save || !parsed.success || parsed.data === view.name) return;
      // Said in the notice bar: the field is gone by the time it answers.
      this.#options.rename(view.id, parsed.data).catch((error: unknown) => {
        problem.textContent = errorText(error);
      });
    };
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
    });
    field.addEventListener('blur', () => finish(true));
    return el('span', { className: 'db-view-rename-box' }, field, problem);
  }

  #draw(force: boolean): void {
    const views = this.#options.views();
    const current = this.#options.current();
    const signature = JSON.stringify([
      views.map((v) => [v.id, v.name]),
      current?.id,
      this.#renaming,
    ]);
    if (signature === this.#drawn && !force) return;
    // A rename field in use stays as it is.
    if (
      !force &&
      this.#renaming &&
      this.#tabs.contains(document.activeElement)
    ) {
      return;
    }
    const hadFocus = this.#tabs.contains(document.activeElement);
    this.#drawn = signature;
    this.#tabs.replaceChildren(
      ...views.map((view) =>
        view.id === this.#renaming
          ? this.#renameField(view)
          : this.#tab(view, view.id === current?.id),
      ),
    );
    this.#more.setAttribute(
      'aria-label',
      current ? `View options for ${current.name}` : 'View options',
    );
    if (
      hadFocus &&
      !this.#renaming &&
      !this.#tabs.contains(document.activeElement)
    ) {
      this.focus();
    }
  }
}
