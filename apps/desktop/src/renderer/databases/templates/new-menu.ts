import type { Page, RowTemplate, RowTemplates } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';
import { latestAnswer } from '../../latest-answer.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from '../table/database-table.ts';
import { addRow } from '../table/new-row.ts';
import { trashRow } from '../table/row-actions.ts';
import { openPopover, type OpenPopover } from '../popover.ts';

/*
 * New in a database's toolbar (#914): the button starts a row from the
 * default template (an empty one without it), and the ▾ beside it lists
 * the templates: Empty row, each template, which a star makes the
 * default, and New template. A template's … shows what else it can do:
 * edit it as a page, make it the default, duplicate or delete it.
 */

export interface NewMenuOptions {
  shell: Shell;
  database(): Page | undefined;
  /** Adds a row from `template`: the default for undefined, none for null. */
  newRow(template?: string | null): void;
  signal?: AbortSignal | undefined;
}

/** A menu item that says why when it can't run. */
function item(
  words: string,
  run: () => void,
  {
    why,
    className = '',
  }: { why?: string | undefined; className?: string } = {},
): HTMLButtonElement {
  const made = button(
    words,
    () => {
      if (made.getAttribute('aria-disabled') !== 'true') run();
    },
    { className: `menu-item property-menu-item ${className}`.trim() },
  );
  made.setAttribute('role', 'menuitem');
  if (why) {
    made.setAttribute('aria-disabled', 'true');
    made.title = why;
  }
  return made;
}

/** A template's name as New lists it. */
const nameOf = (template: RowTemplate) => template.title || 'Untitled';

export class NewMenu {
  readonly element: HTMLElement;
  #options: NewMenuOptions;
  #toggle = iconButton('chevronDown', 'New row from a template');
  #open: OpenPopover | undefined;
  #panel = el('div', { className: 'db-new-menu' });
  #listed: RowTemplates | undefined;
  #answers = latestAnswer(() => this.#open !== undefined);

  constructor(options: NewMenuOptions) {
    this.#options = options;
    const add = button('New', () => this.#run(() => options.newRow()), {
      className: 'quiet with-icon db-new-button',
      title: 'New row, from the default template if there is one',
    });
    add.prepend(icon('plus'));
    this.#toggle.classList.add('quiet', 'db-new-toggle');
    this.#toggle.setAttribute('aria-haspopup', 'menu');
    this.#toggle.setAttribute('aria-expanded', 'false');
    this.#toggle.addEventListener('click', () => {
      if (this.#open) this.close(true);
      else this.open();
    });
    this.#panel.setAttribute('role', 'menu');
    this.#panel.setAttribute('aria-label', 'New row from');
    this.#panel.addEventListener('keydown', (event) => this.#arrows(event));
    this.element = el('div', { className: 'db-new' }, add, this.#toggle);
    options.signal?.addEventListener('abort', () => this.close());
  }

  /** Whether the list is open. */
  get busy(): boolean {
    return this.#open !== undefined;
  }

  /** Opens the list of templates under ▾, the keys on its first item. */
  open(): void {
    if (this.#open || !this.#options.database()) return;
    this.#toggle.setAttribute('aria-expanded', 'true');
    this.#panel.replaceChildren(
      el('p', { className: 'db-new-note' }, 'Loading templates…'),
    );
    const mine = openPopover(this.#toggle, this.#panel, () => {
      this.#toggle.setAttribute('aria-expanded', 'false');
      if (this.#open === mine) this.#open = undefined;
      this.#answers.drop();
    });
    this.#open = mine;
    void this.#load();
  }

  close(focusToggle = false): void {
    this.#open?.close(focusToggle);
  }

  async #load(focus?: string): Promise<void> {
    const database = this.#options.database();
    if (!database) return;
    const asked = this.#answers.ask();
    try {
      const listed = await this.#options.shell.api.call('databases.templates', {
        databaseId: database.id,
      });
      if (asked.stale()) return;
      this.#show(listed, focus);
    } catch (error) {
      if (asked.stale()) return;
      this.#panel.replaceChildren(
        el('p', { className: 'db-new-note' }, 'Could not read the templates.'),
        item('Try again', () => void this.#load()),
      );
      this.#options.shell.showError(error);
    }
  }

  /** Draws the list; `focus` names the item to give the keys. */
  #show(listed: RowTemplates, focus = 'empty'): void {
    this.#listed = listed;
    const offline = this.#options.shell.connected
      ? undefined
      : 'Waiting for Ariadne.';
    const lines = listed.templates.map((t) => this.#line(t, listed, offline));
    const empty = item(
      'Empty row',
      () => this.#run(() => this.#options.newRow(null)),
      {
        why: offline,
      },
    );
    empty.dataset.key = 'empty';
    const create = item('New template', () => this.createTemplate(), {
      why: offline,
      className: 'with-icon',
    });
    create.prepend(icon('plus'));
    create.dataset.key = 'create';
    this.#panel.replaceChildren(
      el('p', { className: 'menu-group' }, 'New row from'),
      empty,
      ...lines,
      el('div', { className: 'menu-separator', role: 'separator' }),
      create,
    );
    if (listed.templates.length === 0) {
      create.before(
        el(
          'p',
          { className: 'db-new-note' },
          'A template fills in a new row’s properties and text.',
        ),
      );
    }
    this.#focus(focus);
  }

  /** A template's line: new row from it, its star, and its … menu. */
  #line(t: RowTemplate, listed: RowTemplates, offline: string | undefined) {
    const isDefault = t.id === listed.defaultId;
    const start = item(
      nameOf(t),
      () => this.#run(() => this.#options.newRow(t.id)),
      { why: offline, className: 'db-new-template' },
    );
    if (t.icon) start.prepend(el('span', { className: 'page-icon' }, t.icon));
    if (isDefault) {
      start.append(el('span', { className: 'db-new-default' }, 'Default'));
    }
    start.dataset.key = t.id;
    const star = iconButton(
      'star',
      isDefault
        ? `Stop starting new rows from ${nameOf(t)}`
        : `Start new rows from ${nameOf(t)}`,
    );
    star.classList.add('quiet', 'small', 'db-new-star');
    star.setAttribute('role', 'menuitemcheckbox');
    star.setAttribute('aria-checked', String(isDefault));
    star.setAttribute('aria-pressed', String(isDefault));
    star.dataset.key = `star:${t.id}`;
    star.addEventListener('click', () =>
      this.#setDefault(isDefault ? null : t.id, star.dataset.key),
    );
    const more = iconButton('more', `${nameOf(t)}: template options`);
    more.classList.add('quiet', 'small');
    more.setAttribute('role', 'menuitem');
    more.setAttribute('aria-haspopup', 'menu');
    more.addEventListener('click', () => this.#actions(t, offline));
    if (offline) star.disabled = more.disabled = true;
    return el('div', { className: 'db-new-line' }, start, star, more);
  }

  /** Shows what else template `t` can do, in place of the list. */
  #actions(t: RowTemplate, offline: string | undefined): void {
    const listed = this.#listed;
    if (!listed) return;
    const isDefault = t.id === listed.defaultId;
    const back = item('Back to templates', () => this.#show(listed, t.id), {
      className: 'with-icon',
    });
    back.prepend(icon('chevronLeft'));
    const remove = item('Delete template', () => this.#delete(t), {
      why: offline,
      className: 'danger',
    });
    const edit = item('Edit template', () => this.#edit(t.id));
    this.#panel.replaceChildren(
      back,
      el('p', { className: 'menu-group' }, nameOf(t)),
      edit,
      item(
        isDefault ? 'Stop using as default' : 'Use as default',
        () => this.#setDefault(isDefault ? null : t.id, t.id),
        { why: offline },
      ),
      item('Duplicate template', () => this.createTemplate(t.id), {
        why: offline,
      }),
      remove,
    );
    edit.focus();
  }

  /** Runs `work` once the list is closed, the keys back on New's ▾. */
  #run(work: () => void): void {
    // Keys back on ▾, where they stay if the row can't be added.
    this.close(true);
    work();
  }

  #setDefault(id: string | null, focus: string | undefined): void {
    const database = this.#options.database();
    if (!database) return;
    const asked = this.#answers.ask();
    this.#options.shell.run(
      this.#options.shell.api
        .call('databases.setDefaultTemplate', { databaseId: database.id, id })
        .then((listed) => {
          if (!asked.stale()) this.#show(listed, focus);
        }),
    );
  }

  /** Makes a template, empty or a copy of `from`, and opens it to edit. */
  createTemplate(from?: string): void {
    const { shell } = this.#options;
    const database = this.#options.database();
    if (!database) return;
    this.close();
    shell.run(
      (async () => {
        // The host copies what it has stored: send the last edits first.
        if (from && !(await shell.saveAll())) {
          throw new Error(
            'Could not save the template; try again in a moment.',
          );
        }
        const page = await shell.api.call('databases.createTemplate', {
          databaseId: database.id,
          ...(from ? { from } : {}),
        });
        if (!shell.pages.some((p) => p.id === page.id)) shell.pages.push(page);
        shell.renderTree();
        await this.#openPage(page.id);
      })(),
    );
  }

  #edit(id: string): void {
    this.close();
    this.#options.shell.run(this.#openPage(id));
  }

  async #openPage(id: string): Promise<void> {
    const { shell } = this.#options;
    shell.showPages(id);
    await shell.openPage(id);
  }

  #delete(t: RowTemplate): void {
    this.close(true);
    this.#options.shell.run(trashRow(this.#options.shell, t.id));
  }

  #focus(key: string): void {
    const target =
      this.#panel.querySelector<HTMLElement>(
        `[data-key="${CSS.escape(key)}"]`,
      ) ?? this.#panel.querySelector<HTMLElement>('[data-key]');
    target?.focus();
  }

  /**
   * Up and Down move between the lines, Home and End to the ends; Left and
   * Right move along a template's line to its star and ….
   */
  #arrows(event: KeyboardEvent): void {
    const active = document.activeElement;
    const line = active?.closest('.db-new-line');
    const across = line
      ? [...line.querySelectorAll<HTMLButtonElement>('button')].filter(
          (button) => !button.disabled,
        )
      : [];
    const sideways = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (sideways !== undefined) {
      const at = across.findIndex((element) => element === active);
      const to = across[at + sideways];
      if (to) to.focus();
      event.preventDefault();
      return;
    }
    const items = [
      ...this.#panel.querySelectorAll<HTMLElement>('.property-menu-item'),
    ];
    const at = items.findIndex(
      (element) => element === active || element === across[0],
    );
    const next = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined || items.length === 0) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }
}

/**
 * Puts New and its templates in `table`'s toolbar, adding rows to the
 * database `database` names. Answers with the menu, for its commands.
 */
export function attachNewMenu({
  shell,
  table,
  database,
  signal,
}: {
  shell: Shell;
  table: DatabaseTable;
  database(): Page | undefined;
  signal?: AbortSignal | undefined;
}): NewMenu {
  const menu = new NewMenu({
    shell,
    database,
    newRow: (template) => {
      const shown = database();
      if (shown) shell.run(addRow(shell, table, shown, { template }));
    },
    signal,
  });
  table.toolbar.addActions(menu.element);
  return menu;
}
