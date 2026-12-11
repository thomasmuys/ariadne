import { ACTION_NOTICE_MS, type ShowNotice } from '../../notice.ts';
import type { TasksContext } from '../tasks-context.ts';

/** What the task view tells the rest of the window about its trash. */
export interface TaskTrashOptions {
  /** Says a delete happened, with its Undo, in the window's notice bar. */
  notify: ShowNotice;
  /** The trash changed: the sidebar lists it again. */
  changed(): void;
}

export interface DeleteUndo {
  /** Says tasks went to the trash (`text`) and offers to bring them back. */
  deleted(text: string, trashed: readonly string[]): void;
  /**
   * Brings back the last delete while its Undo shows (Ctrl+Z). False when
   * there is none.
   */
  undo(): boolean;
}

/**
 * The Undo after a delete in the task view: the notice offers it for a few
 * seconds, and Ctrl+Z in the view does the same meanwhile. Undo restores
 * the trash entries the delete made, subtasks and all.
 */
export function createDeleteUndo(
  context: TasksContext,
  options: TaskTrashOptions | undefined,
): DeleteUndo {
  let last: { ids: readonly string[]; until: number } | undefined;

  async function restore(ids: readonly string[]): Promise<void> {
    last = undefined;
    context.changes.drop();
    try {
      const { restored } = await context.api.call('tasks.untrash', {
        ids: [...ids],
      });
      const [first] = restored.filter((task) => ids.includes(task.id));
      context.announce(
        restored.length === 1 && first
          ? `${first.key} restored.`
          : `${restored.length} tasks restored.`,
      );
      await context.refresh();
      context.tasksChanged();
      options?.changed();
      // The Undo button went with the notice: land on the task instead.
      if (first && document.activeElement === document.body)
        context.focusKey(`${first.id}:open`);
    } catch (error) {
      context.onError(error);
      await context.refresh();
    }
  }

  return {
    deleted(text, trashed) {
      options?.changed();
      if (!options) {
        context.announce(text);
        return;
      }
      const ids = [...trashed];
      last = { ids, until: Date.now() + ACTION_NOTICE_MS };
      options.notify(text, {
        label: 'Undo',
        name: `Undo: ${text}`,
        run: () => context.run(restore(ids)),
      });
    },
    undo() {
      if (!last || Date.now() > last.until) return false;
      context.run(restore(last.ids));
      return true;
    },
  };
}
