import type { BulkTaskChange, Task } from '@ariadne/contracts';
import { createTaskDrag } from '../task-drag.ts';
import type { GroupMove, ListGroup } from '../task-groups.ts';
import { dropIndex, groupByStatus } from '../task-moves.ts';
import {
  findTask,
  type TaskFieldChange,
  type TasksContext,
} from '../tasks-context.ts';

/** A group of the list as drops see it. */
interface DropSection {
  readonly element: HTMLElement;
  readonly list: HTMLElement;
  /** The group as last drawn. */
  readonly group: ListGroup;
}

export interface ListDrops {
  /** The task being dragged, if any. */
  readonly dragging: string | undefined;
  /** Makes `handle` drag `task` out of `section`. */
  draggable(handle: HTMLElement, task: Task, section: DropSection): void;
  /** Makes `section` take tasks dragged from other groups, or within it. */
  accept(section: DropSection): void;
  endStray(): void;
}

/**
 * Dragging tasks between the list's groups (#820): a task dropped on
 * another group takes that group's value of the field grouped by (moving
 * it to the High group sets High), and grouped by status in manual order a
 * task also lands where it is dropped, as on the board. A group that can't
 * take the task (Overdue, a closed sprint) shows no drop. Priority, due
 * date and project change as the selection's bar changes them, so Ctrl+Z
 * takes them back.
 */
export function createListDrops({
  context,
  root,
  change,
  drawWaiting,
}: {
  context: TasksContext;
  root: HTMLElement;
  change(change: BulkTaskChange, ids: readonly string[]): void;
  drawWaiting(): void;
}): ListDrops {
  /** The group the drag started in. */
  let from: string | undefined;
  const marker = document.createElement('li');
  marker.className = 'drop-marker';
  const drag = createTaskDrag(root, () => {
    from = undefined;
    marker.remove();
    for (const target of root.querySelectorAll('.drop-target')) {
      target.classList.remove('drop-target');
    }
    drawWaiting();
  });

  /** In manual order by status, a drop lands at a place in the group. */
  const placed = () =>
    context.filters.listGroup === 'status' && context.filters.sort === 'manual';

  /** What dropping the dragged task on `group` does, if it can go there. */
  function dropOf(
    group: ListGroup,
  ): { task: Task; move: GroupMove } | undefined {
    const task = findTask(context.tasks, drag.id);
    if (!task) return undefined;
    if (group.key === from) {
      return placed() ? { task, move: { status: task.status } } : undefined;
    }
    const move = group.moveIn(task, from);
    return move && { task, move };
  }

  /** The row the drop at `y` goes before, if any. */
  function rowAfter(list: HTMLElement, y: number): HTMLElement | undefined {
    const others = [...list.querySelectorAll<HTMLElement>('li.task')].filter(
      (li) => li.dataset.id !== drag.id,
    );
    const middles = others.map((li) => {
      const box = li.getBoundingClientRect();
      return box.top + box.height / 2;
    });
    return others[dropIndex(middles, y)];
  }

  /** Moves `task` into status group `group`, before `beforeId` if placed. */
  function moveTo(task: Task, group: ListGroup, beforeId?: string): void {
    const status = group.status ?? task.status;
    if (!placed()) {
      context.move(task.id, status);
      return;
    }
    const others = groupByStatus(context.tasks)[status].filter(
      (t) => t.id !== task.id,
    );
    const at = others.findIndex((t) => t.id === beforeId);
    // Below the last row shown, not below every hidden one too.
    const last = group.tasks.filter((t) => t.id !== task.id).at(-1);
    const end = last ? others.indexOf(last) + 1 : others.length;
    context.move(task.id, status, at < 0 ? end : at);
  }

  function setFields(task: Task, fields: TaskFieldChange): void {
    const bulk = asBulk(fields);
    if (bulk) change(bulk, [task.id]);
    else context.setFields(task, fields);
  }

  function dropped(section: DropSection, event: DragEvent): void {
    const drop = dropOf(section.group);
    if (!drop) return;
    event.preventDefault();
    const beforeId = rowAfter(section.list, event.clientY)?.dataset.id;
    drag.end();
    const { task, move } = drop;
    if ('status' in move) moveTo(task, section.group, beforeId);
    else setFields(task, move.fields);
    if (section.group.key !== from) {
      context.announce(`${task.key} moved to ${section.group.name}.`);
    }
  }

  return {
    get dragging() {
      return drag.id;
    },
    draggable(handle, task, section) {
      drag.draggable(handle, task);
      handle.addEventListener('dragstart', () => {
        from = section.group.key;
      });
    },
    accept(section) {
      const { element, list } = section;
      element.addEventListener('dragover', (event) => {
        if (!drag.id || !dropOf(section.group)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        element.classList.add('drop-target');
        if (!placed() || list.hidden) return;
        const before = rowAfter(list, event.clientY);
        if (before) list.insertBefore(marker, before);
        else list.append(marker);
      });
      element.addEventListener('dragleave', (event) => {
        // Crossing into a row inside the group keeps the mark.
        const to = event.relatedTarget as Node | null;
        if (to && element.contains(to)) return;
        element.classList.remove('drop-target');
        if (list.contains(marker)) marker.remove();
      });
      element.addEventListener('drop', (event) => dropped(section, event));
    },
    endStray: () => drag.endStray(),
  };
}

/**
 * A change of one field the selection's bar can make too (priority, due
 * date, project), as that change; others go to the task alone.
 */
function asBulk(fields: TaskFieldChange): BulkTaskChange | undefined {
  const keys = Object.keys(fields);
  if (keys.length !== 1) return undefined;
  if (fields.priority !== undefined) {
    return { field: 'priority', priority: fields.priority };
  }
  if (fields.dueDate !== undefined) {
    return { field: 'dueDate', dueDate: fields.dueDate };
  }
  if (fields.projectId !== undefined) {
    return { field: 'project', projectId: fields.projectId };
  }
  return undefined;
}
