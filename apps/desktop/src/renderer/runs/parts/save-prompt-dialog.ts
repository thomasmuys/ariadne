import { MAX_PROMPT_NAME_CHARS } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import { createPicker } from '../../picker/picker.ts';
import { suggestedName } from '../state/saved-prompts.ts';
import type { RunsContext } from './context.ts';
import { field } from './project-choice.ts';
import { latestAnswer } from '../../latest-answer.ts';

export interface SavePromptDialog {
  readonly element: HTMLElement;
  /** Asks for a name for `text`, offered in `projectId` unless changed. */
  open(text: string, projectId: string | undefined, opener: HTMLElement): void;
  /** Closes it, if open, and drops a save on its way. */
  close(): void;
}

type DialogContext = Pick<
  RunsContext,
  'api' | 'projects' | 'onNotice' | 'connected'
>;

/** Save as prompt: a name, and the project to offer it in or all of them. */
export function createSavePromptDialog(
  context: DialogContext,
): SavePromptDialog {
  const parts = layout(() => close());
  const { form, nameInput, scope, problem, saveButton } = parts;
  const element = modalDialog(parts.title.id, form);
  let text = '';
  let opener: HTMLElement | undefined;
  /** Each open and close drops it, so a late answer is ignored. */
  const openings = latestAnswer();
  let saving = false;

  function close(): void {
    openings.drop();
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    opener?.focus();
  }

  async function save(): Promise<void> {
    const name = nameInput.value.trim();
    if (!name) {
      problem.textContent = 'Give the prompt a name.';
      nameInput.focus();
      return;
    }
    if (saving) return;
    if (!context.connected) {
      problem.textContent = 'Ariadne is not connected. Try again in a moment.';
      return;
    }
    const mine = openings.last();
    saving = true;
    saveButton.disabled = true;
    try {
      const saved = await context.api.call('prompts.create', {
        name,
        prompt: text,
        projectId: scope.value || null,
      });
      if (mine.stale()) return;
      close();
      context.onNotice(`Saved the prompt ${saved.name}.`);
    } catch (error) {
      if (!mine.stale()) problem.textContent = errorText(error);
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void save();
  });
  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element,
    open(next, projectId, from) {
      openings.drop();
      text = next;
      opener = from;
      const project = context.projects().find((p) => p.id === projectId);
      scope.setChoices([
        ...(project ? [{ value: project.id, text: project.name }] : []),
        { value: '', text: 'All projects' },
      ]);
      scope.value = project?.id ?? '';
      nameInput.value = suggestedName(next);
      problem.textContent = '';
      element.hidden = false;
      setOthersInert(element, true);
      nameInput.focus();
      nameInput.select();
    },
    close,
  };
}

/** The dialog's form, made once. */
function layout(cancel: () => void) {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'save-prompt-title',
    textContent: 'Save as prompt',
  });
  const nameInput = el('input', {
    className: 'field save-prompt-name',
    maxLength: MAX_PROMPT_NAME_CHARS,
  });
  const scope = createPicker({ className: 'field save-prompt-scope' });
  const problem = el('p', { className: 'save-prompt-problem' });
  problem.setAttribute('role', 'alert');
  const saveButton = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Save',
  });
  const form = el(
    'form',
    { className: 'save-prompt' },
    title,
    el('p', {
      className: 'hint',
      textContent:
        'Keep what to do under a name, to pick it from Prompts in New run, a schedule or a task’s run.',
    }),
    field('Name', nameInput),
    field('Offer in', scope),
    problem,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Cancel', cancel),
      saveButton,
    ),
  );
  return { title, form, nameInput, scope, problem, saveButton };
}
