import { button, el } from '../../dom.ts';
import type { Composer } from './state.ts';

/** What the new comment's form does. */
export interface ComposerActions {
  send(): void;
  cancel(): void;
}

/** The form for a new comment on the selected passage. */
export function renderComposer(
  state: Composer,
  actions: ComposerActions,
): HTMLElement {
  const form = el('form', { className: 'comment-composer' });
  form.setAttribute('aria-label', 'New comment');
  const quote = el('blockquote', { textContent: state.quote });
  const input = el('textarea', {
    className: 'field',
    rows: 3,
    placeholder: 'Add a comment…',
    value: state.draft,
  });
  input.setAttribute('aria-label', 'Comment');
  input.dataset.focusKey = 'composer';
  input.addEventListener('input', () => (state.draft = input.value));
  const cancel = button('Cancel', () => actions.cancel());
  const submit = el('button', { type: 'submit', textContent: 'Comment' });
  submit.setAttribute('aria-disabled', String(state.sending));
  const row = el('div', { className: 'comment-actions' }, cancel, submit);
  form.append(quote, input, row);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    actions.send();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      actions.send();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      actions.cancel();
    }
  });
  return form;
}
