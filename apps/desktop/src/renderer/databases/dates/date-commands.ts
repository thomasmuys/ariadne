import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from '../table/database-table.ts';

/**
 * Ctrl+K's commands on a database's calendar or timeline (#910), most also
 * a key on a row: turn to the previous or next stretch or today; move the
 * row the keyboard is on by a day or a week, or one end of its dates;
 * take its date off; open it or peek at it; add a row on its day.
 */
export function dateCommands(
  shell: Shell,
  table: () => DatabaseTable,
): Command[] {
  const dates = () => table().layouts.dates;
  const shown = () => dates() !== undefined;
  const onRow = () => dates()?.focused !== undefined;
  const dated = () => (dates()?.focused?.start ?? null) !== null;
  const canMove = () => shell.connected && dates()?.movable === true && dated();
  const onTimeline = () => canMove() && dates()?.layout === 'timeline';
  const keywords = ['database', 'calendar', 'timeline', 'date', 'row'];
  const focused = () => dates()?.focused?.id;
  const move = (
    id: string,
    title: string,
    days: number,
    words: string[],
  ): Command => ({
    id,
    title,
    keywords: [...keywords, 'move', 'reschedule', ...words],
    enabled: canMove,
    run: () => dates()?.moveFocused(days),
  });
  const edge = (
    id: string,
    title: string,
    which: 'start' | 'end',
    days: number,
  ): Command => ({
    id,
    title,
    keywords: [...keywords, 'resize', 'range', 'length', which],
    enabled: onTimeline,
    run: () => dates()?.resizeFocused(which, days),
  });
  return [
    {
      id: 'database.datesPrevious',
      title: 'Show earlier dates',
      keywords: [...keywords, 'previous', 'back', 'month', 'week'],
      enabled: shown,
      run: () => dates()?.go(-1),
    },
    {
      id: 'database.datesNext',
      title: 'Show later dates',
      keywords: [...keywords, 'next', 'forward', 'month', 'week'],
      enabled: shown,
      run: () => dates()?.go(1),
    },
    {
      id: 'database.datesToday',
      title: 'Show today on the calendar or timeline',
      keywords: [...keywords, 'today', 'now'],
      enabled: shown,
      run: () => dates()?.go(0),
    },
    move('database.rowDayLater', 'Move row a day later', 1, ['right']),
    move('database.rowDayEarlier', 'Move row a day earlier', -1, ['left']),
    move('database.rowWeekLater', 'Move row a week later', 7, ['down']),
    move('database.rowWeekEarlier', 'Move row a week earlier', -7, ['up']),
    edge('database.rowEndLater', 'End row a day later', 'end', 1),
    edge('database.rowEndEarlier', 'End row a day earlier', 'end', -1),
    edge('database.rowStartEarlier', 'Start row a day earlier', 'start', -1),
    edge('database.rowStartLater', 'Start row a day later', 'start', 1),
    {
      id: 'database.rowRemoveDate',
      title: 'Remove the row’s date',
      keywords: [...keywords, 'clear', 'undated', 'no date'],
      enabled: canMove,
      run: () => dates()?.clearFocused(),
    },
    {
      id: 'database.rowOnDay',
      title: 'New row on this day',
      keywords: [...keywords, 'add', 'create', 'new'],
      enabled: () => shell.connected && shown() && dates()?.movable === true,
      run: () => dates()?.addOnDay(),
    },
    {
      id: 'database.openDated',
      title: 'Open the row as page',
      keywords: [...keywords, 'page', 'enter'],
      enabled: onRow,
      run: () => {
        const row = focused();
        if (row) table().peek.open(row);
      },
    },
    {
      id: 'database.peekDated',
      title: 'Open the row beside the view',
      keywords: [...keywords, 'peek', 'preview', 'side', 'space'],
      enabled: onRow,
      run: () => {
        const row = focused();
        if (row) table().peek.show(row);
      },
    },
    {
      id: 'database.datedMenu',
      title: 'Open the row’s menu',
      keywords: [...keywords, 'menu', 'actions'],
      enabled: onRow,
      run: () => dates()?.openMenu(),
    },
  ];
}
