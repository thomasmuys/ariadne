import type { Page } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import { createMenuButton, type MenuChoice } from '../../menu-button.ts';
import type { Shell } from '../../shell.ts';
import { exportCsv } from '../csv/export-csv.ts';
import type { DatabaseTable } from '../table/database-table.ts';

/*
 * The database's own menu in its toolbar (#914), after New: what acts on
 * the whole database rather than a view of it. Duplicate copies it right
 * after itself, with or without its rows, and opens the copy, with Undo;
 * Export saves the view shown as a CSV file.
 */

interface DatabaseChoice extends MenuChoice {
  run(database: Page): void;
}

/** Databases being copied: a second ask while one runs does nothing. */
const copying = new Set<string>();

/**
 * Copies `database`, with its rows when `withRows`, then opens the copy and
 * says so with an Undo that moves it to the trash.
 */
export async function duplicateDatabase(
  shell: Shell,
  database: Page,
  withRows: boolean,
): Promise<void> {
  if (copying.has(database.id)) return;
  copying.add(database.id);
  try {
    await copyAndOpen(shell, database, withRows);
  } finally {
    copying.delete(database.id);
  }
}

async function copyAndOpen(
  shell: Shell,
  database: Page,
  withRows: boolean,
): Promise<void> {
  const title = database.title || 'Untitled';
  // A big database takes a moment: say it is under way.
  shell.showNotice(`Copying “${title}”…`);
  // The host copies what it has stored: send the last edits first.
  if (!(await shell.saveAll())) {
    throw new Error('Could not save your changes; try again in a moment.');
  }
  const copy = await shell.api.call('databases.duplicate', {
    id: database.id,
    withRows,
  });
  await shell.refresh();
  shell.showPages(copy.id);
  await shell.openPage(copy.id);
  shell.showNotice(
    withRows
      ? `Copied “${title}” with its rows.`
      : `Copied “${title}” without its rows.`,
    {
      label: 'Undo',
      name: `Undo copying ${title}`,
      run: () =>
        shell.run(
          shell.api
            .call('pages.delete', { id: copy.id })
            .then(() => shell.refresh()),
        ),
    },
  );
}

/** Puts the database's menu in `table`'s toolbar. */
export function attachDatabaseMenu({
  shell,
  table,
  database,
}: {
  shell: Shell;
  table: DatabaseTable;
  database(): Page | undefined;
}): { close(): void } {
  const opener = iconButton('more', 'Database options');
  opener.classList.add('quiet');
  const menu = el('div', { className: 'menu db-database-menu', hidden: true });
  const choices: DatabaseChoice[] = [
    {
      label: 'Duplicate database',
      run: (page) => shell.run(duplicateDatabase(shell, page, false)),
    },
    {
      label: 'Duplicate with its rows',
      run: (page) => shell.run(duplicateDatabase(shell, page, true)),
    },
    {
      label: 'Export view as CSV',
      run: (page) =>
        shell.run(exportCsv(shell, page, table.views.current()?.id)),
    },
  ];
  const made = createMenuButton<DatabaseChoice>({
    button: opener,
    menu,
    choices: () => choices,
    choose: (choice) => {
      opener.focus();
      const page = database();
      if (page) choice.run(page);
    },
    label: 'Database options',
    floating: true,
  });
  table.toolbar.addActions(opener, menu);
  return { close: () => made.close() };
}
