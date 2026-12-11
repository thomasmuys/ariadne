import type { Task } from '@ariadne/contracts';
import { carryTask } from './today-row.ts';

export interface TodayDrag {
  /** The task being dragged within Today, if any: redraws wait for it. */
  readonly id: string | undefined;
  /** Lets `item` be dragged to another place among `planned`, and take drops. */
  draggable(item: HTMLElement, task: Task, planned: readonly Task[]): void;
}

/**
 * Reordering Today by drag: a row marks the half the pointer is over, and
 * a drop puts the dragged task before or after it. A drag the rows never
 * hear the end of (the row went, the system cancelled it) ends on the
 * document's `dragend` too, so redraws never stay held (PR #361).
 */
export function createTodayDrag(
  area: HTMLElement,
  {
    move,
    ended,
  }: {
    move(id: string, index: number, planned: readonly Task[]): void;
    /** Draws what waited for the drag. */
    ended(): void;
  },
): TodayDrag {
  let id: string | undefined;

  const clearMarks = () => {
    for (const marked of area.querySelectorAll<HTMLElement>('[data-drop]'))
      delete marked.dataset.drop;
  };
  function end(): void {
    if (!id) return;
    id = undefined;
    clearMarks();
    for (const item of area.querySelectorAll('.dragging'))
      item.classList.remove('dragging');
    ended();
  }
  document.addEventListener('dragend', end, true);

  return {
    get id() {
      return id;
    },
    draggable(item, task, planned) {
      item.draggable = true;
      item.addEventListener('dragstart', (event) => {
        id = task.id;
        item.classList.add('dragging');
        carryTask(event, task);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      item.addEventListener('dragover', (event) => {
        if (!id) return;
        event.preventDefault();
        const box = item.getBoundingClientRect();
        clearMarks();
        item.dataset.drop =
          event.clientY > box.top + box.height / 2 ? 'after' : 'before';
      });
      item.addEventListener('drop', (event) => {
        const dragged = id;
        if (!dragged) return;
        event.preventDefault();
        const others = planned.filter((t) => t.id !== dragged);
        const at = others.findIndex((t) => t.id === task.id);
        const after = item.dataset.drop === 'after';
        end();
        if (dragged !== task.id && at >= 0)
          move(dragged, at + Number(after), planned);
      });
    },
  };
}
