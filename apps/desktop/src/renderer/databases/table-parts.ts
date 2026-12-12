/*
 * The database table's parts, for a table whose rows are not row pages: a
 * project's tasks (#1172) draw with the same grid, cells, keys, column
 * menus and footers, and keep their columns the way a view does.
 */

export { TableGrid } from './table/table-grid.ts';
export { createColumnMenus, type ColumnMenus } from './table/column-menu.ts';
export type { SelectKeyAction, TableKeyAction } from './table/table-keys.ts';
export {
  withColumnAt,
  withHidden,
  withSort,
  withWidth,
} from './views/view-columns.ts';
export { columnsPart } from './views/shown-columns.ts';
