import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from './database-table.ts';

/**
 * Ctrl+K's commands on the table cell the keyboard is on (#996), each also
 * a key in the table: open the row or peek at it, edit or clear the cell,
 * the next or previous row, the column's calculation, delete the row, and
 * close the peek; and on the rows selected (#998): select, select all,
 * clear, set a property, duplicate, delete and undo.
 */
export function tableCommands(
  shell: Shell,
  table: () => DatabaseTable,
): Command[] {
  const onCell = () => table().focused !== undefined;
  const can = () => shell.connected && onCell();
  const keywords = ['database', 'table', 'row', 'cell'];
  return [
    {
      id: 'database.openRow',
      title: 'Open row as page',
      keywords: [...keywords, 'page', 'enter'],
      enabled: onCell,
      run: () => table().act({ kind: 'open' }),
    },
    {
      id: 'database.peekRow',
      title: 'Open row beside the table',
      keywords: [...keywords, 'peek', 'preview', 'side', 'space'],
      enabled: onCell,
      run: () => table().act({ kind: 'peek' }),
    },
    {
      id: 'database.closePeek',
      title: 'Close the row beside the table',
      keywords: [...keywords, 'peek', 'close'],
      enabled: () => table().peek.rowId !== undefined,
      run: () => table().peek.close(true),
    },
    {
      id: 'database.editCell',
      title: 'Edit cell',
      keywords: [...keywords, 'value', 'change', 'rename', 'f2'],
      enabled: can,
      run: () => table().act({ kind: 'edit' }),
    },
    {
      id: 'database.clearCell',
      title: 'Clear cell',
      keywords: [...keywords, 'value', 'empty', 'remove', 'delete'],
      enabled: () => can() && table().focused?.column !== 'title',
      run: () => table().act({ kind: 'clear' }),
    },
    {
      id: 'database.nextRow',
      title: 'Next row',
      keywords: [...keywords, 'down', 'move'],
      letter: 'j',
      enabled: onCell,
      run: () => table().moveRow(1),
    },
    {
      id: 'database.previousRow',
      title: 'Previous row',
      keywords: [...keywords, 'up', 'move'],
      letter: 'k',
      enabled: onCell,
      run: () => table().moveRow(-1),
    },
    {
      id: 'database.calculate',
      title: 'Calculate column',
      keywords: [...keywords, 'sum', 'count', 'average', 'footer', 'total'],
      enabled: onCell,
      run: () => table().calculate(),
    },
    {
      id: 'database.deleteRow',
      title: 'Delete row',
      keywords: [...keywords, 'remove', 'trash'],
      enabled: can,
      run: () => table().deleteRow(),
    },
    ...selectionCommands(shell, table),
  ];
}

/** The commands on the rows selected, and on selecting them (#998). */
function selectionCommands(
  shell: Shell,
  table: () => DatabaseTable,
): Command[] {
  const selection = () => table().selection;
  const any = () => table().showing && selection().ids.size > 0;
  const can = () => shell.connected && any();
  const keywords = ['database', 'table', 'rows', 'selected', 'bulk', 'many'];
  return [
    {
      id: 'database.selectRow',
      title: 'Select row',
      keywords: [...keywords, 'pick', 'unselect', 'x'],
      letter: 'x',
      enabled: () => table().focused !== undefined,
      run: () => table().act({ kind: 'select' }),
    },
    {
      id: 'database.selectAll',
      title: 'Select every row',
      keywords: [...keywords, 'all'],
      enabled: () => table().focused !== undefined,
      run: () => table().act({ kind: 'selectAll' }),
    },
    {
      id: 'database.clearSelection',
      title: 'Clear the row selection',
      keywords: [...keywords, 'none', 'unselect'],
      enabled: any,
      run: () => selection().clear(),
    },
    {
      id: 'database.setOnSelected',
      title: 'Set a property on selected rows',
      keywords: [...keywords, 'edit', 'change', 'value', 'property'],
      enabled: can,
      run: () => selection().openSet(),
    },
    {
      id: 'database.duplicateSelected',
      title: 'Duplicate selected rows',
      keywords: [...keywords, 'copy'],
      enabled: can,
      run: () => selection().duplicate(),
    },
    {
      id: 'database.deleteSelected',
      title: 'Delete selected rows',
      keywords: [...keywords, 'remove', 'trash'],
      enabled: can,
      run: () => selection().delete(),
    },
    {
      id: 'database.undoSelected',
      title: 'Undo the last change to selected rows',
      keywords: [...keywords, 'undo', 'back'],
      enabled: () => shell.connected && selection().canUndo,
      run: () => selection().undo(),
    },
  ];
}
