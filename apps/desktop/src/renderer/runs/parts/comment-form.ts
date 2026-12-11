import { MAX_RUN_COMMENT_CHARS } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';

export interface CommentForm {
  readonly element: HTMLFormElement;
  readonly input: HTMLTextAreaElement;
  /** Whether the user typed anything worth keeping. */
  typed(): boolean;
}

interface CommentFormOptions {
  /** Says where the comment goes: "Comment on game.ts, line 4". */
  label: string;
  text?: string;
  /** What the save button says: Comment, or Save for an edit. */
  action: string;
  save(text: string): Promise<void>;
  /** Closes the form without saving. */
  cancel(): void;
  onError(error: unknown): void;
}

/**
 * Writing a comment on lines of a run's changes, or changing one: Ctrl+Enter
 * saves, Esc cancels. What is typed stays when saving fails.
 */
export function createCommentForm(options: CommentFormOptions): CommentForm {
  const input = el('textarea', {
    className: 'field diff-comment-input',
    rows: 3,
    maxLength: MAX_RUN_COMMENT_CHARS,
    value: options.text ?? '',
    placeholder: 'What should change here? (Ctrl+Enter to save)',
  });
  input.setAttribute('aria-label', options.label);
  const save = el('button', {
    type: 'submit',
    className: 'small primary',
    textContent: options.action,
  });
  const cancel = button('Cancel', () => options.cancel(), {
    className: 'small quiet',
  });
  const element = el(
    'form',
    { className: 'diff-comment-form' },
    el('p', { className: 'diff-comment-where', textContent: options.label }),
    input,
    el('div', { className: 'diff-comment-actions' }, save, cancel),
  );
  let saving = false;

  async function submit(): Promise<void> {
    const text = input.value.trim();
    if (!text || saving) return;
    saving = true;
    save.disabled = true;
    save.textContent = 'Saving…';
    try {
      await options.save(text);
    } catch (error) {
      options.onError(error);
    } finally {
      saving = false;
      save.disabled = false;
      save.textContent = options.action;
    }
  }

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void submit();
    } else if (event.key === 'Escape') {
      // Esc closes this form, not a panel or the view around it.
      event.preventDefault();
      event.stopPropagation();
      options.cancel();
    }
  });
  return {
    element,
    input,
    typed: () => input.value.trim() !== (options.text ?? '').trim(),
  };
}
