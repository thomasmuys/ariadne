import type { Command, CommandSource } from '../../commands/registry.ts';
import { fieldKey, fieldsInScope } from '../../custom-fields/field-filters.ts';
import {
  groupingLabel,
  LIST_GROUPINGS,
  sortLabel,
  TASK_SORTS,
  type ListGrouping,
  type TaskSort,
} from '../task-fields.ts';
import { groupingFields } from '../task-groups.ts';
import type { TasksContext } from '../tasks-context.ts';
import type { TaskDisplayMenu } from './task-display-menu.ts';

const keywords = ['display', 'view', 'tasks', 'list'];

/**
 * Ctrl+K's commands for the Display menu (#820) while the list or board
 * shows: open the menu, group the list by each field, order by each, show
 * or hide empty groups, and fold or show every group.
 */
export function createDisplayCommands({
  context,
  display,
  foldAll,
  showing,
}: {
  context: TasksContext;
  display: TaskDisplayMenu;
  foldAll(folded: boolean): void;
  /** Whether the task list is in front, not an open task. */
  showing(): boolean;
}): CommandSource {
  return () => {
    const { layout, filters } = context;
    if (!showing() || (layout !== 'list' && layout !== 'board')) return [];
    const fields = fieldsInScope(context.fields, context.project);
    const open: Command = {
      id: 'tasks.display',
      title: 'Display options',
      keywords: [...keywords, 'group', 'order', 'sort'],
      run: () => display.open(),
    };
    const orders = [...TASK_SORTS, ...fields.map((f) => fieldKey(f.id))].filter(
      (sort) => sort !== filters.sort,
    );
    const orderBy = orders.map((sort: TaskSort): Command => ({
      id: `tasks.orderBy.${sort}`,
      title: `Order tasks by ${sortLabel(sort, context.fields)}`,
      keywords: [...keywords, 'sort', 'order'],
      run: () => display.set({ sort }),
    }));
    if (layout === 'board') return [open, ...orderBy];
    const groupings = [
      ...LIST_GROUPINGS,
      ...groupingFields(fields).map((f) => fieldKey(f.id)),
    ].filter((grouping) => grouping !== filters.listGroup);
    const groupBy = groupings.map((listGroup: ListGrouping): Command => ({
      id: `tasks.groupBy.${listGroup}`,
      title:
        listGroup === 'none'
          ? 'Show tasks without groups'
          : `Group tasks by ${groupingLabel(listGroup, context.fields)}`,
      keywords: [...keywords, 'group'],
      run: () => display.set({ listGroup }),
    }));
    if (filters.listGroup === 'none') return [open, ...groupBy, ...orderBy];
    return [
      open,
      ...groupBy,
      ...orderBy,
      {
        id: 'tasks.emptyGroups',
        title: filters.emptyGroups ? 'Hide empty groups' : 'Show empty groups',
        keywords: [...keywords, 'group', 'empty'],
        run: () => display.set({ emptyGroups: !filters.emptyGroups }),
      },
      {
        id: 'tasks.foldGroups',
        title: 'Fold every group',
        keywords: [...keywords, 'collapse', 'group'],
        run: () => foldAll(true),
      },
      {
        id: 'tasks.unfoldGroups',
        title: 'Show every group',
        keywords: [...keywords, 'expand', 'unfold', 'group'],
        run: () => foldAll(false),
      },
    ];
  };
}
