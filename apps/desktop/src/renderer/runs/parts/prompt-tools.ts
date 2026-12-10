import { button, el } from '../../dom.ts';
import { createMenuButton } from '../../menu-button.ts';
import { anyPromptFor, promptChoices } from '../state/saved-prompts.ts';
import type { RunsContext } from './context.ts';

let menus = 0;

export interface PromptTools {
  /** What to do: its label, Prompts and Save as prompt, then the field. */
  readonly field: HTMLElement;
  /** Redraws for the project and connection now. */
  render(): void;
}

/**
 * The Prompts menu, which fills What to do with a saved prompt, and Save
 * as prompt, which keeps what it holds. `projectId` is the form's project.
 */
export function createPromptTools(
  context: RunsContext,
  input: HTMLTextAreaElement,
  projectId: () => string | undefined,
): PromptTools {
  const { prompts } = context;
  const chevron = el('span', { textContent: ' ▾' });
  chevron.setAttribute('aria-hidden', 'true');
  const menuButton = el(
    'button',
    { type: 'button', className: 'quiet small prompt-menu-button' },
    'Prompts',
    chevron,
  );
  const menu = el('div', {
    className: 'menu prompt-menu',
    id: `prompt-menu-${++menus}`,
  });
  menu.setAttribute('aria-label', 'Saved prompts');
  const saveButton = button(
    'Save as prompt',
    () => {
      const text = input.value.trim();
      if (text) prompts.save(text, projectId(), saveButton);
      else {
        context.onNotice('Write what to do first, then save it as a prompt.');
        input.focus();
      }
    },
    { className: 'quiet small prompt-save' },
  );
  const dropdown = createMenuButton({
    button: menuButton,
    menu,
    choices: () => promptChoices(prompts.items, projectId()),
    choose: (choice) => {
      if (choice.prompt) fill(input, choice.prompt.prompt);
      else prompts.edit(menuButton);
    },
  });

  function render(): void {
    const any = prompts.items.length > 0;
    menuButton.disabled = !context.connected || !any;
    menuButton.title = !any
      ? 'No saved prompts yet. Save one with Save as prompt.'
      : anyPromptFor(prompts.items, projectId())
        ? 'Fill in a saved prompt'
        : 'No saved prompts for this project yet';
    saveButton.disabled = !context.connected;
    if (menuButton.disabled) dropdown.close();
  }
  prompts.onChange(() => {
    // An open menu would still offer a prompt deleted meanwhile.
    dropdown.close();
    render();
  });
  render();

  input.id ||= `run-prompt-${menus}`;
  return {
    field: el(
      'div',
      { className: 'new-run-field prompt-field' },
      el(
        'div',
        { className: 'prompt-field-head' },
        el('label', { htmlFor: input.id, textContent: 'What to do' }),
        el('div', { className: 'prompt-tools' }, menuButton, saveButton, menu),
      ),
      input,
    ),
    render,
  };
}

/**
 * Puts `text` in place of what the field holds, as typing would, so Ctrl+Z
 * brings back what was there.
 */
function fill(input: HTMLTextAreaElement, text: string): void {
  input.focus();
  input.select();
  // execCommand is the only way to keep the field's own undo history.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- see above
  if (!document.execCommand('insertText', false, text)) input.value = text;
  input.setSelectionRange(input.value.length, input.value.length);
}
