import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from './database-table.ts';

/**
 * Ctrl+K's commands on the table cell the keyboard is on (#996), each also
 * a key in the table: open the row or peek at it, edit or clear the cell,
 * the next or previous row, the column's calculation, delete the row, and
 * close the peek.
 */
export function tableCommands(shell: Shell, table: DatabaseTable): Command[] {
  const onCell = () => table.focused !== undefined;
  const can = () => shell.connected && onCell();
  const keywords = ['database', 'table', 'row', 'cell'];
  return [
    {
      id: 'database.openRow',
      title: 'Open row as page',
      keywords: [...keywords, 'page', 'enter'],
      enabled: onCell,
      run: () => table.act({ kind: 'open' }),
    },
    {
      id: 'database.peekRow',
      title: 'Open row beside the table',
      keywords: [...keywords, 'peek', 'preview', 'side', 'space'],
      enabled: onCell,
      run: () => table.act({ kind: 'peek' }),
    },
    {
      id: 'database.closePeek',
      title: 'Close the row beside the table',
      keywords: [...keywords, 'peek', 'close'],
      enabled: () => table.peekOpen,
      run: () => table.closePeek(),
    },
    {
      id: 'database.editCell',
      title: 'Edit cell',
      keywords: [...keywords, 'value', 'change', 'rename', 'f2'],
      enabled: can,
      run: () => table.act({ kind: 'edit' }),
    },
    {
      id: 'database.clearCell',
      title: 'Clear cell',
      keywords: [...keywords, 'value', 'empty', 'remove', 'delete'],
      enabled: () => can() && table.focused?.column !== 'title',
      run: () => table.act({ kind: 'clear' }),
    },
    {
      id: 'database.nextRow',
      title: 'Next row',
      keywords: [...keywords, 'down', 'move'],
      letter: 'j',
      enabled: onCell,
      run: () => table.moveRow(1),
    },
    {
      id: 'database.previousRow',
      title: 'Previous row',
      keywords: [...keywords, 'up', 'move'],
      letter: 'k',
      enabled: onCell,
      run: () => table.moveRow(-1),
    },
    {
      id: 'database.calculate',
      title: 'Calculate column',
      keywords: [...keywords, 'sum', 'count', 'average', 'footer', 'total'],
      enabled: onCell,
      run: () => table.calculate(),
    },
    {
      id: 'database.deleteRow',
      title: 'Delete row',
      keywords: [...keywords, 'remove', 'trash'],
      enabled: can,
      run: () => table.deleteRow(),
    },
  ];
}
