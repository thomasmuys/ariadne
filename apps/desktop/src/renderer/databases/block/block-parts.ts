import type { Page, Property, PropertyValue } from '@ariadne/contracts';
import type { DatabaseBlockActions } from '@ariadne/editor';
import { DatabaseTable } from '../table/database-table.ts';
import { addRow } from '../table/new-row.ts';
import { attachNewMenu } from '../templates/new-menu.ts';
import type { ShownView } from '../views/database-views.ts';
import { button, el } from '../../dom.ts';
import { icon, iconButton } from '../../icons.ts';
import type { MenuChoice } from '../../menu-button.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import type { Shell } from '../../shell.ts';
import type { BlockState } from './block-state.ts';

/*
 * The parts of a database block (#911): its elements, the choices in its
 * menu, and the table that draws its rows with a peek of its own.
 */

export interface BlockParts {
  head: HTMLElement;
  name: HTMLInputElement;
  linked: HTMLElement;
  open: HTMLButtonElement;
  more: HTMLButtonElement;
  menu: HTMLElement;
  note: HTMLElement;
  fix: HTMLButtonElement;
  pick: HTMLElement;
  picker: Picker;
  rows: HTMLElement;
}

/** Builds a block's elements into `dom`. */
export function blockParts(dom: HTMLElement): BlockParts {
  const name = el('input', {
    className: 'db-block-name',
    type: 'text',
    placeholder: 'Untitled',
  });
  name.setAttribute('aria-label', 'Database name');
  const linked = el('span', { className: 'db-block-linked' });
  const open = iconButton('link', 'Open as page');
  const more = iconButton('more', 'Database block actions');
  const menu = el('div', { className: 'menu' });
  const head = el(
    'div',
    { className: 'db-block-head' },
    icon('database'),
    name,
    linked,
    open,
    more,
    menu,
  );
  const note = el('p', { className: 'db-block-note' });
  const fix = button('', () => {}, { className: 'small' });
  const picker = createPicker({
    className: 'field small db-block-pick',
    label: 'Database to show',
  });
  const pick = el('div', { className: 'db-block-picker' }, picker);
  const rows = el('section', { className: 'database-table' });
  rows.setAttribute('aria-label', 'Rows');
  dom.replaceChildren(head, note, fix, pick, rows);
  return {
    head,
    name,
    linked,
    open,
    more,
    menu,
    note,
    fix,
    pick,
    picker,
    rows,
  };
}

export type Choice = MenuChoice & { run(): void };

/** The block's menu: Open as page, Turn into page and Remove block. */
export function menuChoices(
  state: BlockState,
  actions: DatabaseBlockActions,
  run: { open(): void; remove(): void },
): Choice[] {
  const choices: Choice[] = [];
  if (state.kind === 'database') {
    choices.push({ label: 'Open as page', run: run.open });
  }
  if (!actions.editable()) return choices;
  if (state.kind === 'database' && state.inline) {
    const { page } = state;
    choices.push({
      label: 'Turn into page',
      run: () => actions.becomePageLink(page.id),
    });
  }
  choices.push({ label: 'Remove block', run: run.remove });
  return choices;
}

/** A block's table and the peek beside it, which go together. */
export function blockTable(options: {
  shell: Shell;
  rows: HTMLElement;
  /** The database shown, while it shows. */
  database(): Page | undefined;
  /** Escape left the rows: back to the page. */
  leave(): void;
  shown: ShownView;
}): { table: DatabaseTable; newRow(): void; destroy(): void } {
  const { shell } = options;
  const peekRoot = el('aside', { className: 'side-panel row-peek' });
  peekRoot.hidden = true;
  document.body.append(peekRoot);
  const newRow = (values?: readonly [Property, PropertyValue][]) => {
    const database = options.database();
    if (database) shell.run(addRow(shell, table, database, { values }));
  };
  const table: DatabaseTable = new DatabaseTable({
    shell,
    root: options.rows,
    peekRoot,
    newRow,
    onLeave: options.leave,
    shown: options.shown,
  });
  const menu = attachNewMenu({ shell, table, database: options.database });
  return {
    table,
    newRow: () => newRow(),
    destroy() {
      menu.close();
      table.destroy();
      peekRoot.remove();
    },
  };
}
