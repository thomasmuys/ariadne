import { todayCount, type Task } from '@ariadne/contracts';
import { el } from '../dom.ts';

/**
 * The data a dragged task carries, its id: Today in the sidebar takes any
 * task dropped on it, from the board, the calendar or the task list.
 */
export const TASK_DRAG_TYPE = 'application/x-ariadne-task';

/** Makes a drag carry `task`, so Today in the sidebar can take it. */
export function carryTask(event: DragEvent, task: Task): void {
  event.dataTransfer?.setData('text/plain', `${task.key} ${task.title}`);
  event.dataTransfer?.setData(TASK_DRAG_TYPE, task.id);
}

/** What the Today row's screen reader text says for `count` open tasks. */
export function todayText(count: number): string {
  return count === 1 ? '1 task left today' : `${count} tasks left today`;
}

export interface TodayRowOptions {
  /** Puts the task dropped on the row in Today. */
  add(id: string): void;
}

export interface TodayRow {
  /** Shows how many tasks in Today are still open. */
  render(tasks: readonly Task[], today: string): void;
}

/**
 * The count on the sidebar's Today row, and the row taking tasks dropped
 * on it into Today.
 */
export function createTodayRow(
  row: HTMLElement,
  options: TodayRowOptions,
): TodayRow {
  const badge = el('span', { className: 'nav-badge', hidden: true });
  badge.setAttribute('aria-hidden', 'true');
  // After the key, which is faded until hovered, so the count sits at the
  // row's end like the other rows' counts.
  row.append(badge);

  const carriesTask = (event: DragEvent) =>
    event.dataTransfer?.types.includes(TASK_DRAG_TYPE) ?? false;
  row.addEventListener('dragover', (event) => {
    if (!carriesTask(event) || (row as HTMLButtonElement).disabled) return;
    event.preventDefault();
    // As the board's own drags allow, or the drop never comes.
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    row.classList.add('drop-target');
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
  row.addEventListener('drop', (event) => {
    row.classList.remove('drop-target');
    const id = event.dataTransfer?.getData(TASK_DRAG_TYPE);
    if (!id) return;
    event.preventDefault();
    options.add(id);
  });

  return {
    render(tasks, today) {
      const count = todayCount(tasks, today);
      badge.hidden = count === 0;
      badge.textContent = String(count);
      if (count === 0) row.removeAttribute('aria-description');
      else row.setAttribute('aria-description', todayText(count));
    },
  };
}
