import type { Page, Property, PropertyValue } from '@ariadne/contracts';
import { createPageFlag } from '../page-flags.ts';
import { $, type Shell } from '../shell.ts';
import type { Command } from '../commands/registry.ts';
import { createPropertyBlock, type PropertyBlock } from './property-block.ts';
import { rowCount, rowsOf } from './rows.ts';
import { tableCommands } from './table/table-commands.ts';
import { DatabaseTable } from './table/database-table.ts';
import { cardCommands } from './cards/card-commands.ts';
import { viewCommands } from './views/view-commands.ts';

/**
 * Commands on the property whose value has the block's tab stop (#934):
 * its menu at the name, the type or an armed Delete, a copy, and moves.
 */
function propertyCommands(shell: Shell, block: PropertyBlock): Command[] {
  const can = () => shell.connected && block.focused !== undefined;
  const keywords = ['database', 'property', 'field', 'column'];
  return [
    {
      id: 'database.renameProperty',
      title: 'Rename property',
      keywords: [...keywords, 'name', 'menu'],
      enabled: can,
      run: () => block.openMenu('name'),
    },
    {
      id: 'database.changePropertyType',
      title: 'Change property type',
      keywords: [...keywords, 'type', 'convert', 'retype'],
      enabled: can,
      run: () => block.openMenu('type'),
    },
    {
      id: 'database.duplicateProperty',
      title: 'Duplicate property',
      keywords: [...keywords, 'copy'],
      enabled: can,
      run: () => block.duplicate(),
    },
    {
      id: 'database.movePropertyUp',
      title: 'Move property up',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => block.move(-1),
    },
    {
      id: 'database.movePropertyDown',
      title: 'Move property down',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => block.move(1),
    },
    {
      id: 'database.deleteProperty',
      title: 'Delete property',
      keywords: [...keywords, 'remove'],
      enabled: can,
      run: () => block.openMenu('delete'),
    },
  ];
}

export interface DatabasePage {
  /** Shows whether the open page is a database, and its rows if it is. */
  render(): void;
  setConnected(connected: boolean): void;
}

/** What turning `page` into a database or back did, in words. */
export function turnedText(page: Page, rows: number): string {
  const title = page.title || 'Untitled';
  return page.isDatabase
    ? `“${title}” is a database now, with ${rowCount(rows)}.`
    : `“${title}” is a page again; its rows are subpages.`;
}

/** The database page `page` is a row of, if its parent is one. */
function databaseOf(
  page: Page | undefined,
  pages: readonly Page[],
): Page | undefined {
  if (!page?.parentId) return undefined;
  const parent = pages.find((p) => p.id === page.parentId);
  return parent?.isDatabase ? parent : undefined;
}

/** Sets each of `values` on row `rowId`, one after another. */
async function setValues(
  shell: Shell,
  rowId: string,
  values: readonly [Property, PropertyValue][],
): Promise<void> {
  for (const [property, value] of values) {
    await shell.api.call('databases.setValue', {
      rowId,
      propertyId: property.id,
      value,
    });
  }
}

/**
 * Databases on the page (epic #882): Turn into database and Turn into page
 * from the header's Database button and Ctrl+K, each with Undo, the rows
 * as a table under a database's title (#996), and a row's properties under
 * its title (#933).
 */
export function createDatabasePage(shell: Shell): DatabasePage {
  const { api, run } = shell;

  const openPage = (): Page | undefined =>
    shell.current && shell.pages.find((p) => p.id === shell.current?.id);

  const toggle = createPageFlag({
    shell,
    button: $<HTMLButtonElement>('#page-database'),
    flag: 'isDatabase',
    store: (id, isDatabase) =>
      api.call('pages.setDatabase', { id, isDatabase }),
    changed: (page) => announce(page),
  });

  /** Says what changed, with Undo, which turns it back without asking. */
  function announce(page: Page): void {
    shell.showNotice(turnedText(page, rowsOf(page.id, shell.pages).length), {
      label: 'Undo',
      name: page.isDatabase
        ? 'Undo, turn back into a page'
        : 'Undo, turn back into a database',
      run: () => run(toggle.set(page.id, !page.isDatabase)),
    });
  }

  function turn(isDatabase: boolean): void {
    const page = openPage();
    if (!page) return;
    run(
      toggle.set(page.id, isDatabase).then((updated) => {
        if (updated) announce(updated);
      }),
    );
  }

  /**
   * Adds a row at the end holding `values` (a board group's), its title
   * ready to type: in its cell, or beside the cards.
   */
  async function newRow(
    values: readonly [Property, PropertyValue][] = [],
  ): Promise<void> {
    const database = openPage();
    if (!database?.isDatabase) return;
    const row = await api.call('pages.create', { parentId: database.id });
    // The host's change event may have listed it already.
    if (!shell.pages.some((p) => p.id === row.id)) shell.pages.push(row);
    shell.renderTree();
    table.focus(row.id);
    await setValues(shell, row.id, values);
    if (!table.cards) return table.act({ kind: 'edit' });
    table.peek.show(row.id);
    table.peek.focus();
  }

  const table = new DatabaseTable({
    shell,
    root: $('#database-table'),
    peekRoot: $('#row-peek'),
    newRow: (values) => run(newRow(values)),
    onLeave: () => shell.current?.editor.commands.focus('start'),
  });

  const properties = createPropertyBlock({
    root: $('#row-properties'),
    api,
    showError: (error) => shell.showError(error),
    notify: (text, action) => shell.showNotice(text, action),
    onLeave: () => shell.current?.editor.commands.focus(),
  });

  const can = (isDatabase: boolean) => () =>
    shell.connected && openPage()?.isDatabase === isDatabase;
  shell.commands.add(
    {
      id: 'database.turnOn',
      title: 'Turn into database',
      keywords: ['database', 'table', 'properties', 'rows', 'subpages'],
      enabled: can(false),
      run: () => turn(true),
    },
    {
      id: 'database.turnOff',
      title: 'Turn into page',
      keywords: ['database', 'page', 'subpages'],
      enabled: can(true),
      run: () => turn(false),
    },
    {
      id: 'database.addProperty',
      title: 'Add a property',
      keywords: ['database', 'property', 'field', 'column', 'row'],
      enabled: () => shell.connected && (properties.showing || table.showing),
      run: () => (properties.showing ? properties.add() : table.addProperty()),
    },
    {
      id: 'database.toggleEmptyProperties',
      title: 'Show or hide empty properties',
      keywords: ['database', 'property', 'empty', 'fold'],
      enabled: () => properties.showing,
      run: () => properties.toggleEmpty(),
    },
    ...propertyCommands(shell, properties),
    {
      id: 'database.newRow',
      title: 'New row',
      keywords: ['database', 'add', 'create', 'page'],
      enabled: can(true),
      run: () => run(newRow()),
    },
    ...tableCommands(shell, table),
    ...cardCommands(shell, table),
    ...viewCommands(shell, table),
  );

  return {
    render() {
      toggle.render();
      const page = openPage();
      table.show(page?.isDatabase ? page : undefined);
      const database = databaseOf(page, shell.pages);
      properties.show(
        page && database ? { id: page.id, databaseId: database.id } : undefined,
      );
    },
    setConnected(connected) {
      toggle.setConnected(connected);
      table.setConnected(connected);
      properties.setConnected(connected);
    },
  };
}
