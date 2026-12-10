import {
  applyLink,
  linkHref,
  removeLink,
  selectedLink,
  type Editor,
} from '@ariadne/editor';
import { button, el } from '../dom.ts';

export interface LinkFieldOptions {
  /** The editor the bar is showing for. */
  editor(): Editor | undefined;
  /** Puts the focus back in the editor, its selection kept. */
  backToEditor(): void;
}

export interface LinkField {
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  /** Fills the field from the link the selection is in. */
  fill(editor: Editor): void;
}

const PROBLEM = 'Type a web address, such as example.com, or a mail address.';

/**
 * The link's address field, which the bar shows in place of its buttons:
 * Apply (or Enter) links the selected text, Remove link takes it off, and an
 * address that is no web or mail address is refused with the reason.
 */
export function createLinkField({
  editor,
  backToEditor,
}: LinkFieldOptions): LinkField {
  const input = el('input', {
    type: 'text',
    className: 'field small',
    placeholder: 'Paste or type a link',
    spellcheck: false,
  });
  input.setAttribute('aria-label', 'Link address');
  const problem = el('span', {
    id: 'format-link-problem',
    className: 'format-problem',
    hidden: true,
  });
  const remove = () => {
    const current = editor();
    if (current) removeLink(current);
    backToEditor();
  };
  const removeButton = button('Remove link', remove);
  const form = el(
    'form',
    { className: 'format-link', hidden: true },
    input,
    el('button', {
      type: 'submit',
      className: 'primary',
      textContent: 'Apply',
    }),
    removeButton,
    problem,
  );

  const showProblem = (shown: boolean) => {
    problem.hidden = !shown;
    problem.textContent = shown ? PROBLEM : '';
    if (shown) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', problem.id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  };
  input.addEventListener('input', () => showProblem(false));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const current = editor();
    if (!current) return;
    // Clearing the address of a link takes the link off.
    if (!input.value.trim() && selectedLink(current)) return remove();
    const href = linkHref(input.value);
    if (!href) return showProblem(true);
    applyLink(current, href);
    backToEditor();
  });

  return {
    form,
    input,
    fill(current) {
      const href = selectedLink(current);
      input.value = href ?? '';
      removeButton.hidden = href === undefined;
      showProblem(false);
    },
  };
}
