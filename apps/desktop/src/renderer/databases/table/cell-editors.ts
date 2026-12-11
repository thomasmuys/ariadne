import type { Page, Property, RowProperties } from '@ariadne/contracts';
import type { Shell } from '../../shell.ts';
import { didAction } from '../../tips/actions.ts';
import { createEditors, type Editors } from '../property-editors.ts';
import type { TableRows } from './table-rows.ts';

/*
 * The property block's editors on a database table's cells (#996): they
 * open on the cell of the row being edited and store on that row.
 */

export interface CellEditorsOptions {
  shell: Shell;
  rows: TableRows;
  /** The database shown. */
  database(): Page | undefined;
  /** The row an editor opened on. */
  row(): string | undefined;
  cell(row: string, property: string): HTMLElement | undefined;
  /** A value is being stored on row `forRow`. */
  store(forRow: string): void;
  /** Add a property added `property`; `focus` its column if asked. */
  added(property: Property, focus: boolean): void;
  closed(): void;
}

export function createCellEditors(options: CellEditorsOptions): Editors {
  const { shell, rows } = options;
  const blank = (): RowProperties | undefined => {
    const database = options.database();
    return (
      database && {
        databaseId: database.id,
        properties: [...rows.properties()],
        values: {},
        createdAt: database.updatedAt,
        updatedAt: database.updatedAt,
        createdBy: 'user',
        editedBy: 'user',
      }
    );
  };
  return createEditors({
    api: shell.api,
    showError: (error) => shell.showError(error),
    current: () => {
      const id = options.row();
      return (id === undefined ? undefined : rows.row(id)) ?? blank();
    },
    rowId: options.row,
    cell: (id) => {
      const at = options.row();
      return at === undefined ? undefined : options.cell(at, id);
    },
    store: (property, value, forRow) => {
      didAction('database-value-set');
      options.store(forRow);
      rows.store(forRow, property, value);
    },
    added: (property, focus) => {
      rows.added(property);
      options.added(property, focus);
    },
    closed: options.closed,
  });
}
