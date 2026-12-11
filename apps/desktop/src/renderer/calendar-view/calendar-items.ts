import type { Task } from '@ariadne/contracts';
import type { TaskChipScope } from '../task-dates/task-due-chip.ts';
import { acceptTaskDrops } from '../tasks/task-drag.ts';

/** What the Calendar view's tasks and drop targets share. */
export interface ItemScope extends TaskChipScope {
  /** Every task, to find the one dropped. */
  tasks(): readonly Task[];
}

/** The id of the line that says how to move a task, for its description. */
export const MOVE_HINT_ID = 'calendar-view-move-hint';

/** The Calendar view's scope, with its tasks named `calendar-view-task`. */
export function itemScope(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'today' | 'follow' | 'tasks'> & {
    openTask(id: string): void;
  },
): ItemScope {
  return {
    ...scope,
    prefix: 'calendar-view',
    hintId: MOVE_HINT_ID,
    focusKey: (task) => `task:${task.id}`,
    openTask: (task) => scope.openTask(task.id),
  };
}

/** Makes `target` take a dragged task and move it to `day`. */
export function dropTarget(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  target: HTMLElement,
  day: string,
): void {
  acceptTaskDrops(scope.drag, target, (id) => moveDropped(scope, id, day));
}

/**
 * Makes a row of `days` side by side take a dragged task, moving it to the
 * day under the pointer: bars over several days sit across the columns.
 */
export function dropOnColumns(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  row: HTMLElement,
  days: readonly string[],
): void {
  acceptTaskDrops(scope.drag, row, (id, event) =>
    moveDropped(scope, id, dayAt(row, days, event)),
  );
}

/** The day of `days` under a drop on `row`. */
function dayAt(
  row: HTMLElement,
  days: readonly string[],
  event: DragEvent,
): string | undefined {
  const cell = (event.target as HTMLElement | null)?.closest<HTMLElement>(
    '[data-day]',
  );
  if (cell?.dataset.day) return cell.dataset.day;
  const { left, width } = row.getBoundingClientRect();
  if (width <= 0) return undefined;
  const index = Math.floor(((event.clientX - left) / width) * days.length);
  return days[Math.min(days.length - 1, Math.max(0, index))];
}

/** Moves the dropped task `id` to `day`. */
function moveDropped(
  scope: Pick<ItemScope, 'dues' | 'tasks'>,
  id: string,
  day: string | undefined,
): void {
  const task = scope.tasks().find((candidate) => candidate.id === id);
  if (task && day) scope.dues.move(task, day);
}
