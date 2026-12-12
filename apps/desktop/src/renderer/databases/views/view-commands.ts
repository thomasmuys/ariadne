import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from '../table/database-table.ts';
import { withHidden } from './view-columns.ts';

/** How much Make column wider or narrower changes it, in pixels. */
const WIDTH_STEP = 40;

/**
 * Ctrl+K's commands on a database's views (#997) while one shows: add,
 * rename, duplicate, move and delete the view shown, open its Filter, Sort
 * and Display menus and the search, and hide, move, widen or narrow the
 * column the keyboard is on.
 */
export function viewCommands(
  shell: Shell,
  table: () => DatabaseTable,
): Command[] {
  const showing = () => table().showing && table().views.loaded;
  const ctx: Context = {
    table,
    showing,
    can: () => shell.connected && showing(),
    run: (work) => shell.run(work),
  };
  return [...tabCommands(ctx), ...menuCommands(ctx), ...columnCommands(ctx)];
}

interface Context {
  table: () => DatabaseTable;
  showing(): boolean;
  can(): boolean;
  run(work: Promise<unknown>): void;
}

const keywords = ['database', 'view', 'tab'];

/** Add, rename, duplicate, move and delete the view shown. */
function tabCommands({ table, can, run }: Context): Command[] {
  const view = () => table().views.current();
  return [
    {
      id: 'database.newView',
      title: 'New view',
      keywords: [...keywords, 'add', 'create', 'saved'],
      enabled: can,
      run: () =>
        run(
          table()
            .views.create()
            .then((made) => {
              if (made) table().toolbar.tabs.startRename(made.id);
            }),
        ),
    },
    {
      id: 'database.renameView',
      title: 'Rename view',
      keywords: [...keywords, 'name'],
      enabled: can,
      run: () => {
        const id = view()?.id;
        if (id) table().toolbar.tabs.startRename(id);
      },
    },
    {
      id: 'database.duplicateView',
      title: 'Duplicate view',
      keywords: [...keywords, 'copy'],
      enabled: can,
      run: () => {
        const id = view()?.id;
        if (id) run(table().views.duplicate(id));
      },
    },
    {
      id: 'database.moveViewLeft',
      title: 'Move view left',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => {
        const id = view()?.id;
        if (id) run(table().views.move(id, -1));
      },
    },
    {
      id: 'database.moveViewRight',
      title: 'Move view right',
      keywords: [...keywords, 'reorder', 'order'],
      enabled: can,
      run: () => {
        const id = view()?.id;
        if (id) run(table().views.move(id, 1));
      },
    },
    {
      id: 'database.deleteView',
      title: 'Delete view',
      keywords: [...keywords, 'remove'],
      enabled: () => can() && table().views.list().length > 1,
      run: () => {
        const id = view()?.id;
        if (id) run(table().views.remove(id));
      },
    },
  ];
}

/** The Filter, Sort and Display menus and the search. */
function menuCommands({ table, can, showing }: Context): Command[] {
  return [
    {
      id: 'database.filter',
      title: 'Filter rows',
      keywords: [...keywords, 'filter', 'where', 'condition', 'f'],
      letter: 'f',
      enabled: can,
      run: () => table().toolbar.open('filter'),
    },
    {
      id: 'database.sort',
      title: 'Sort rows',
      keywords: [...keywords, 'sort', 'order', 'ascending', 'descending'],
      enabled: can,
      run: () => table().toolbar.open('sort'),
    },
    {
      id: 'database.display',
      title: 'Display options',
      keywords: [
        ...keywords,
        'layout',
        'properties',
        'columns',
        'wrap',
        'ordering',
      ],
      enabled: can,
      run: () => table().toolbar.open('display'),
    },
    {
      id: 'database.search',
      title: 'Search in database',
      keywords: [...keywords, 'find', 'rows'],
      enabled: showing,
      run: () => table().toolbar.focusSearch(),
    },
  ];
}

/** Wrap, and hide, move, widen or narrow the column the keyboard is on. */
function columnCommands({ table, can }: Context): Command[] {
  const onColumn = () => {
    const column = table().focused?.column;
    return can() && column !== undefined && column !== 'title';
  };
  return [
    {
      id: 'database.wrap',
      title: 'Wrap long text',
      keywords: [...keywords, 'wrap', 'cut', 'lines', 'text'],
      enabled: can,
      run: () => table().changeView((s) => ({ ...s, wrap: !s.wrap })),
    },
    {
      id: 'database.hideColumn',
      title: 'Hide column',
      keywords: [...keywords, 'column', 'property', 'hide'],
      enabled: onColumn,
      run: () => {
        const column = table().focused?.column;
        if (column) table().changeView((s) => withHidden(s, column, true));
      },
    },
    {
      id: 'database.moveColumnLeft',
      title: 'Move column left',
      keywords: [...keywords, 'column', 'property', 'reorder'],
      enabled: onColumn,
      run: () => table().moveFocusedColumn(-1),
    },
    {
      id: 'database.moveColumnRight',
      title: 'Move column right',
      keywords: [...keywords, 'column', 'property', 'reorder'],
      enabled: onColumn,
      run: () => table().moveFocusedColumn(1),
    },
    {
      id: 'database.widenColumn',
      title: 'Make column wider',
      keywords: [...keywords, 'column', 'width', 'resize'],
      enabled: () => can() && table().focused !== undefined,
      run: () => table().resizeFocusedColumn(WIDTH_STEP),
    },
    {
      id: 'database.narrowColumn',
      title: 'Make column narrower',
      keywords: [...keywords, 'column', 'width', 'resize'],
      enabled: () => can() && table().focused !== undefined,
      run: () => table().resizeFocusedColumn(-WIDTH_STEP),
    },
  ];
}
