import { actorText, type TaskActivityEntry } from '@ariadne/contracts';
import { fromBase64 } from '@ariadne/editor';
import * as Y from 'yjs';
import { button, el } from '../dom.ts';
import type { MountEditor, MountedEditor } from '../tasks/task-descriptions.ts';
import { activityTime, entryText } from './activity-text.ts';
import { activityLine } from './activity-line.ts';
import { createCommentForm, type CommentForm } from './comment-form.ts';

export interface CommentViewOptions {
  mountEditor: MountEditor;
  openRun(id: string): void;
  /** Stores new words for comment `id`; resolves true once stored. */
  edit(id: string, state: string): Promise<boolean>;
  /** Deletes the comment, offering to undo it. */
  remove(entry: TaskActivityEntry): void;
}

export interface CommentView {
  readonly element: HTMLLIElement;
  /**
   * Shows `entry` as it now stands. The words redraw only when they
   * changed, and an edit under way stays as the user left it.
   */
  update(entry: TaskActivityEntry, now: Date): void;
  /** Stores an edit under way that changed the words, before the view goes. */
  leave(): void;
  destroy(): void;
}

/** Whether the user wrote it, and so may edit or delete it. */
const isOwn = (entry: TaskActivityEntry) => entry.actor.kind === 'user';

/**
 * A comment in a task's activity: who wrote it and when, its words in a
 * read-only editor (chips and links work), and Edit and Delete for the
 * user's own. Edit swaps the words for an editor with Save and Cancel.
 */
export function createCommentView(
  first: TaskActivityEntry,
  options: CommentViewOptions,
): CommentView {
  let entry = first;
  const id = first.comment?.id ?? '';
  const element = el('li', { className: 'task-activity-entry task-comment' });
  element.dataset.kind = 'commented';
  const head = el('div', { className: 'task-comment-head' });
  const edited = el('span', { className: 'task-comment-edited' });
  const editButton = button('Edit', () => startEditing(), {
    className: 'quiet small',
  });
  editButton.dataset.focusKey = `comment:edit:${id}`;
  const deleteButton = button('Delete', () => options.remove(entry), {
    className: 'quiet small',
  });
  deleteButton.dataset.focusKey = `comment:delete:${id}`;
  const buttons = el(
    'span',
    { className: 'task-comment-buttons' },
    editButton,
    deleteButton,
  );
  // The line redraws as time goes by; the buttons stay, keeping focus.
  const line = el('div', { className: 'task-comment-line' });
  head.append(line, buttons);
  const body = el('div', { className: 'task-comment-body' });
  element.append(head, body);

  /** The words on show, and the editor showing them. */
  let shown: { state: string; doc: Y.Doc; editor: MountedEditor } | undefined;
  let form: { form: CommentForm; from: string } | undefined;

  function showWords(state: string): void {
    body.hidden = !state;
    if (shown?.state === state) return;
    hideWords();
    if (!state) return;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, fromBase64(state));
    const label = `Comment by ${actorText(entry.actor)}`;
    const editor = options.mountEditor(body, doc, label, {
      comment: { editable: false },
    });
    shown = { state, doc, editor };
  }

  function hideWords(): void {
    shown?.editor.destroy();
    shown?.doc.destroy();
    shown = undefined;
  }

  function startEditing(): void {
    const from = entry.comment?.state;
    if (form || !from) return;
    const editing = createCommentForm({
      mountEditor: options.mountEditor,
      label: 'Edit your comment',
      submit: 'Save',
      initial: from,
      onSubmit: async (state) => {
        const stored = await options.edit(id, state);
        if (stored) stopEditing();
        return stored;
      },
      onCancel: () => stopEditing(),
    });
    form = { form: editing, from };
    body.hidden = true;
    element.append(editing.element);
    editing.focus();
    draw(new Date());
  }

  /** Back to the words, with focus on Edit where it was in the form. */
  function stopEditing(): void {
    if (!form) return;
    const typing = form.form.element.contains(document.activeElement);
    form.form.destroy();
    form.form.element.remove();
    form = undefined;
    draw(new Date());
    if (typing && !editButton.hidden) editButton.focus();
  }

  function draw(now: Date): void {
    // The comment, unless it was deleted.
    const live = entry.comment?.deletedAt === null ? entry.comment : undefined;
    // Deleted elsewhere: nothing left to edit.
    if (!live && form) stopEditing();
    const text = entryText(entry, now);
    const said = activityLine(entry, text, { ...options, now });
    edited.textContent = live?.editedAt ? ' · edited' : '';
    edited.title = live?.editedAt
      ? `Edited ${activityTime(live.editedAt, now)}`
      : '';
    said.append(edited);
    line.replaceChildren(said);
    // Each one, so a focused button that goes is known to have gone.
    editButton.hidden = deleteButton.hidden =
      !isOwn(entry) || !live || form !== undefined;
    if (form) body.hidden = true;
    else showWords(live?.state ?? '');
  }

  return {
    element,
    update(next, now) {
      entry = next;
      draw(now);
    },
    leave() {
      const words = form?.form.words();
      if (form && words && words !== form.from) void options.edit(id, words);
    },
    destroy() {
      form?.form.destroy();
      form = undefined;
      hideWords();
    },
  };
}
