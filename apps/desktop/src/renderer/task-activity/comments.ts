import type { TaskActivityEntry } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { el } from '../dom.ts';
import type { ShowNotice } from '../notice.ts';
import type { MountEditor } from '../tasks/task-descriptions.ts';
import { createCommentForm, type CommentForm } from './comment-form.ts';
import { createCommentView, type CommentView } from './comment-view.ts';

/** Where an unsent comment waits, per task, across quits. */
const draftKey = (taskId: string) => `ariadne.taskComment.draft.${taskId}`;

export interface TaskCommentsOptions {
  api: Pick<AriadneBridge, 'call'>;
  mountEditor: MountEditor;
  openRun(id: string): void;
  /** Shows the entry a write returned, in place of the one shown. */
  apply(entry: TaskActivityEntry): void;
  /** Says a delete happened, with its Undo. */
  notify?: ShowNotice | undefined;
  onError(error: unknown): void;
  /** Keeps unsent comments; `localStorage` by default. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export interface TaskComments {
  /** The box to write a new comment in. */
  readonly composer: HTMLElement;
  /** Shows the box for task `taskId`, with what was left unsent in it. */
  show(taskId: string | undefined, key?: string): void;
  /** The list item for a `commented` entry, kept from draw to draw. */
  item(entry: TaskActivityEntry, now: Date): HTMLLIElement;
  /** Lets go of the comments no longer among `shown`. */
  keep(shown: readonly TaskActivityEntry[]): void;
  /** Puts the cursor in the box to write a comment. */
  start(): void;
}

/**
 * Writing, editing and deleting comments in a task's activity. A comment
 * left unsent stays in its box, across switching tasks and quitting; an
 * edit left open is saved as the task closes, like a description.
 */
export function createTaskComments({
  api,
  mountEditor,
  openRun,
  apply,
  notify,
  onError,
  storage = localStorage,
}: TaskCommentsOptions): TaskComments {
  const composer = el('div', { className: 'task-comment-new' });
  let form: CommentForm | undefined;
  const views = new Map<string, CommentView>();

  /** Sends a write and shows its answer. Resolves false when it failed. */
  async function write(
    work: Promise<TaskActivityEntry>,
  ): Promise<TaskActivityEntry | undefined> {
    try {
      const entry = await work;
      apply(entry);
      return entry;
    } catch (error) {
      onError(error);
      return undefined;
    }
  }

  function remove(entry: TaskActivityEntry): void {
    const { comment } = entry;
    if (!comment) return;
    void write(api.call('tasks.comments.delete', { id: comment.id })).then(
      (deleted) => {
        if (!deleted) return;
        notify?.('Comment deleted.', {
          label: 'Undo',
          name: 'Undo: comment deleted',
          run: () =>
            void write(
              api.call('tasks.comments.restore', {
                id: comment.id,
                state: comment.state,
              }),
            ),
        });
      },
    );
  }

  const viewOptions = {
    mountEditor,
    openRun,
    edit: async (id: string, state: string) =>
      !!(await write(api.call('tasks.comments.edit', { id, state }))),
    remove,
  };

  function leave(): void {
    for (const view of views.values()) {
      view.leave();
      view.destroy();
    }
    views.clear();
    form?.destroy();
    form = undefined;
    composer.replaceChildren();
  }

  return {
    composer,
    show(taskId, key) {
      leave();
      if (!taskId) return;
      const draft = storage.getItem(draftKey(taskId)) ?? undefined;
      form = createCommentForm({
        mountEditor,
        label: key ? `Comment on ${key}` : 'Comment on the task',
        placeholder: 'Write a comment…',
        submit: 'Comment',
        initial: draft,
        clearOnSend: true,
        onSubmit: async (state) =>
          !!(await write(api.call('tasks.comments.add', { taskId, state }))),
        onChange: (state) => {
          if (state) storage.setItem(draftKey(taskId), state);
          else storage.removeItem(draftKey(taskId));
        },
      });
      composer.append(form.element);
    },
    item(entry, now) {
      const id = entry.comment?.id ?? '';
      let view = views.get(id);
      if (!view) {
        view = createCommentView(entry, viewOptions);
        views.set(id, view);
      }
      view.update(entry, now);
      return view.element;
    },
    keep(shown) {
      const ids = new Set(shown.map((entry) => entry.comment?.id));
      for (const [id, view] of views) {
        if (ids.has(id)) continue;
        view.destroy();
        views.delete(id);
      }
    },
    start: () => form?.focus(),
  };
}
