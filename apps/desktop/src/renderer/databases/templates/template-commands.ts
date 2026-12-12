import type { Page } from '@ariadne/contracts';
import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import {
  attachDatabaseMenu,
  duplicateDatabase,
} from '../database-menu/database-menu.ts';
import { exportCsv } from '../csv/export-csv.ts';
import type { DatabaseTable } from '../table/database-table.ts';
import { attachNewMenu } from './new-menu.ts';

/**
 * Puts New with its templates and the database's menu in a database
 * page's toolbar (#914), and answers with their Ctrl+K commands, which
 * work while the page `open` names is a database.
 */
export function toolbarCommands(
  shell: Shell,
  table: DatabaseTable,
  open: () => Page | undefined,
): Command[] {
  const database = () => {
    const page = open();
    return page?.isDatabase ? page : undefined;
  };
  const menu = attachNewMenu({ shell, table, database });
  attachDatabaseMenu({ shell, table, database });
  const can = () => shell.connected && database() !== undefined;
  const keywords = ['database', 'template', 'row'];
  const copy = (withRows: boolean) => () => {
    const page = database();
    if (page) shell.run(duplicateDatabase(shell, page, withRows));
  };
  return [
    {
      id: 'database.newRowFromTemplate',
      title: 'New row from a template',
      keywords: [...keywords, 'add', 'create', 'page'],
      enabled: can,
      run: () => menu.open(),
    },
    {
      id: 'database.newTemplate',
      title: 'New row template',
      keywords: [...keywords, 'add', 'create'],
      enabled: can,
      run: () => menu.createTemplate(),
    },
    {
      id: 'database.duplicate',
      title: 'Duplicate database',
      keywords: ['database', 'copy', 'clone'],
      enabled: can,
      run: copy(false),
    },
    {
      id: 'database.exportCsv',
      title: 'Export view as CSV',
      keywords: ['database', 'csv', 'spreadsheet', 'download', 'save'],
      enabled: can,
      run: () => {
        const page = database();
        if (page) shell.run(exportCsv(shell, page, table.views.current()?.id));
      },
    },
    {
      id: 'database.duplicateWithRows',
      title: 'Duplicate database with its rows',
      keywords: ['database', 'copy', 'clone', 'rows'],
      enabled: can,
      run: copy(true),
    },
  ];
}
