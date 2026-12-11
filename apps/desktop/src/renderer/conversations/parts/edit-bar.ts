import type { ConversationMessage, ReplyChange } from '@ariadne/contracts';
import type { DraftAttachments } from './draft-attachments.ts';
import { button, el } from '../../dom.ts';
import {
  keepingChangeFocus,
  replyChanges,
  type ReplyChangesOptions,
} from './reply-changes.ts';

/** What the question being edited replaces. */
export interface Replacing {
  /** How many answers it had, which sending drops. */
  answers: number;
  /** What those answers changed, which stays unless undone. */
  changes: ReplyChange[];
}

/**
 * What sending the edit of question `id` drops, and what that changed;
 * undefined while nothing is edited.
 */
export function replacingOf(
  messages: readonly ConversationMessage[],
  id: number | undefined,
): Replacing | undefined {
  if (id === undefined) return undefined;
  const answers = messages.filter((m) => m.id > id && m.role === 'assistant');
  return {
    answers: answers.length,
    changes: answers.flatMap((a) => a.changes),
  };
}

export interface EditBar {
  readonly element: HTMLElement;
  /** Shows what sending replaces; hides the bar for undefined. */
  render(replacing: Replacing | undefined): void;
}

/**
 * Above the question box while the last question is edited: that sending
 * replaces it and its answers, Cancel, and what those answers changed in
 * the workspace with Undo, since the changes stay when the answers go.
 */
export function createEditBar(
  options: ReplyChangesOptions & { cancel(): void },
): EditBar {
  const cancel = button('Cancel', () => options.cancel(), {
    className: 'quiet small',
    title: 'Cancel the edit (Esc)',
  });
  const say = el('span', { className: 'chat-edit-text' });
  const changes = el('div', { className: 'chat-edit-changes' });
  const element = el(
    'div',
    { className: 'chat-edit-bar' },
    el('p', { className: 'chat-edit-head' }, say, cancel),
    changes,
  );
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Editing your question');
  element.hidden = true;

  return {
    element,
    render(replacing) {
      element.hidden = !replacing;
      if (!replacing) return;
      const its = replacing.answers === 1 ? 'its answer' : 'its answers';
      say.textContent = `Editing your question. Send replaces it and ${its}.`;
      const listed = replyChanges(replacing.changes, options);
      keepingChangeFocus(changes, () =>
        changes.replaceChildren(
          ...(listed.length > 0
            ? [
                el('p', {
                  className: 'chat-edit-note',
                  textContent:
                    replacing.answers === 1
                      ? 'Its answer changed these. They stay unless you undo them:'
                      : 'Its answers changed these. They stay unless you undo them:',
                }),
                ...listed,
              ]
            : []),
        ),
      );
    },
  };
}

/** Editing the last question in the question box. */
export interface ComposerEdit {
  readonly bar: EditBar;
  /** The question being edited, if any. */
  readonly editing: number | undefined;
  /** Puts `question` and what it carried in the box, setting the draft aside. */
  start(question: ConversationMessage): void;
  /** Ends editing; `putBack` puts the draft set aside back in the box. */
  end(putBack: boolean): void;
  /** Ends editing as Cancel and Esc do: the draft comes back. */
  cancel(): void;
}

/**
 * Edit in the question box: the question's text and attachments take the
 * box's place, and whatever was there comes back on Cancel or once the
 * edit is sent. `changed` runs as editing starts or ends.
 */
export function createComposerEdit({
  input,
  attachments,
  changed,
  ...changeOptions
}: ReplyChangesOptions & {
  input: HTMLTextAreaElement;
  attachments: Pick<DraftAttachments, 'replaceWith'>;
  changed(): void;
}): ComposerEdit {
  let editing: { id: number; text: string; restore: () => void } | undefined;
  const bar = createEditBar({ ...changeOptions, cancel: () => cancel() });

  function end(putBack: boolean): void {
    if (!editing) return;
    const { text, restore } = editing;
    editing = undefined;
    restore();
    if (putBack) input.value = text;
    changed();
  }

  function cancel(): void {
    if (!editing) return;
    end(true);
    input.focus();
  }

  return {
    bar,
    get editing() {
      return editing?.id;
    },
    start(question) {
      // Editing again keeps the draft set aside the first time.
      const text = editing?.text ?? input.value;
      editing?.restore();
      editing = {
        id: question.id,
        text,
        restore: attachments.replaceWith(question.attachments),
      };
      input.value = question.text;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      changed();
    },
    end,
    cancel,
  };
}
