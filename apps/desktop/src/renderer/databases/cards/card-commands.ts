import type { Command } from '../../commands/registry.ts';
import type { Shell } from '../../shell.ts';
import type { DatabaseTable } from '../table/database-table.ts';

/**
 * Ctrl+K's commands on the board, list or gallery (#909), each also a key
 * on a card: open it or peek at it, move it to another group (its menu,
 * or the next or previous group), delete it; and on the group the
 * keyboard is in: fold it, move it, or add a row to it.
 */
export function cardCommands(
  shell: Shell,
  table: () => DatabaseTable,
): Command[] {
  const onCard = () => table().layouts.cards?.focused !== undefined;
  const canMove = () =>
    shell.connected && onCard() && table().layouts.cards?.grouped === true;
  const inGroup = () =>
    shell.connected && table().layouts.cards?.focusedGroup !== undefined;
  const keywords = ['database', 'card', 'board', 'list', 'gallery', 'row'];
  const focused = () => table().layouts.cards?.focused?.row;
  return [
    {
      id: 'database.openCard',
      title: 'Open card as page',
      keywords: [...keywords, 'page', 'enter'],
      enabled: onCard,
      run: () => {
        const row = focused();
        if (row) table().peek.open(row);
      },
    },
    {
      id: 'database.peekCard',
      title: 'Open card beside the view',
      keywords: [...keywords, 'peek', 'preview', 'side', 'space'],
      enabled: onCard,
      run: () => {
        const row = focused();
        if (row) table().peek.show(row);
      },
    },
    {
      id: 'database.moveCardToGroup',
      title: 'Move card to group…',
      keywords: [...keywords, 'move', 'group', 'column', 'status', 'menu'],
      enabled: canMove,
      run: () => table().layouts.cards?.openMenu(),
    },
    {
      id: 'database.moveCardNext',
      title: 'Move card to the next group',
      keywords: [...keywords, 'move', 'group', 'column', 'right', 'down'],
      enabled: canMove,
      run: () => table().layouts.cards?.moveFocused(1),
    },
    {
      id: 'database.moveCardPrevious',
      title: 'Move card to the previous group',
      keywords: [...keywords, 'move', 'group', 'column', 'left', 'up'],
      enabled: canMove,
      run: () => table().layouts.cards?.moveFocused(-1),
    },
    {
      id: 'database.deleteCard',
      title: 'Delete card',
      keywords: [...keywords, 'remove', 'trash'],
      enabled: () => shell.connected && onCard(),
      run: () => table().layouts.cards?.removeFocused(),
    },
    {
      id: 'database.foldGroup',
      title: 'Fold or unfold group',
      keywords: [...keywords, 'group', 'column', 'collapse', 'expand'],
      enabled: inGroup,
      run: () => table().layouts.cards?.foldFocused(),
    },
    {
      id: 'database.moveGroupEarlier',
      title: 'Move group earlier',
      keywords: [...keywords, 'group', 'column', 'reorder', 'left', 'up'],
      enabled: inGroup,
      run: () => table().layouts.cards?.moveFocusedGroup(-1),
    },
    {
      id: 'database.moveGroupLater',
      title: 'Move group later',
      keywords: [...keywords, 'group', 'column', 'reorder', 'right', 'down'],
      enabled: inGroup,
      run: () => table().layouts.cards?.moveFocusedGroup(1),
    },
    {
      id: 'database.newRowInGroup',
      title: 'New row in this group',
      keywords: [...keywords, 'add', 'create', 'group', 'column'],
      enabled: inGroup,
      run: () => table().layouts.cards?.addToFocusedGroup(),
    },
  ];
}
