import type { Task } from '@ariadne/contracts';

/** The task being dragged in a layout (board cards, calendar days). */
export interface TaskDrag {
  /** The id of the task being dragged, if any. Redraws wait while one is. */
  readonly id: string | undefined;
  /** Makes `item` drag `task`. */
  draggable(item: HTMLElement, task: Task): void;
  /** Ends the drag and draws anything that changed while it went on. */
  end(): void;
  /** Ends a drag the item never heard the end of. */
  endStray(): void;
}

/**
 * Tracks one drag at a time. A drag the item never hears the end of (its
 * element went away, or the system cancelled it) must not leave the view
 * frozen, so the document can end it too (PR #361).
 */
export function createTaskDrag(
  root: HTMLElement,
  /** Clears drop marks and draws what waited for the drag. */
  onEnd: () => void,
): TaskDrag {
  let id: string | undefined;

  function end(): void {
    id = undefined;
    for (const item of root.querySelectorAll('.dragging')) {
      item.classList.remove('dragging');
    }
    onEnd();
  }
  const endStray = () => {
    if (id) end();
  };
  document.addEventListener('dragend', endStray, true);
  document.addEventListener('drop', () => setTimeout(endStray, 0), true);
  document.addEventListener('pointerdown', endStray, true);

  return {
    get id() {
      return id;
    },
    draggable(item, task) {
      item.draggable = true;
      item.addEventListener('dragstart', (event) => {
        id = task.id;
        item.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', `${task.key} ${task.title}`);
        }
      });
      item.addEventListener('dragend', endStray);
    },
    end,
    endStray,
  };
}

/**
 * Makes `target` take a task dragged with `drag`: it marks itself while a
 * task is over it, and `dropped` gets the task's id and the drop.
 */
export function acceptTaskDrops(
  drag: TaskDrag,
  target: HTMLElement,
  dropped: (id: string, event: DragEvent) => void,
): void {
  target.addEventListener('dragover', (event) => {
    if (!drag.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    target.classList.add('drop-target');
  });
  target.addEventListener('dragleave', (event) => {
    // Crossing into a task inside the target keeps the mark.
    const to = event.relatedTarget as Node | null;
    if (!to || !target.contains(to)) target.classList.remove('drop-target');
  });
  target.addEventListener('drop', (event) => {
    const id = drag.id;
    if (!id) return;
    event.preventDefault();
    drag.end();
    dropped(id, event);
  });
}
