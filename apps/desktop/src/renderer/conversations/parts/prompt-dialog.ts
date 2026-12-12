import {
  MAX_CONVERSATION_TEXT_CHARS,
  MAX_PROMPT_NAME_CHARS,
  AssistantPromptText,
  type AssistantPrompt,
} from '@ariadne/contracts';
import { button, el, uniqueId } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { showFieldProblem } from '../../field-problem/field-problem.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import { createPicker } from '../../picker/picker.ts';
import type { PromptLibrary } from '../prompt-library.ts';
import {
  assistantChoiceFrom,
  assistantValue,
} from '../state/assistant-choice.ts';

const KEEP = 'keep';

/** The same editor opens from Settings and from a question in the transcript. */
export function editPrompt(
  library: PromptLibrary,
  from: HTMLElement,
  initial?: AssistantPrompt | string,
): () => void {
  const saved = typeof initial === 'string' ? undefined : initial;
  const question = typeof initial === 'string' ? initial : (saved?.text ?? '');
  const { title, name, text, model, problem, save } = controls(
    library,
    saved,
    question,
  );
  const form = el(
    'form',
    { className: 'assistant-prompt-form' },
    title,
    field('Name', name),
    field('Text', text),
    el('p', {
      className: 'hint',
      textContent:
        'Put {cursor} where you want to type after inserting the prompt.',
    }),
    field('Model', model),
    problem,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Cancel', close),
      ...(saved ? [button('Save a copy', () => void submit(true))] : []),
      save,
    ),
  );
  const backdrop = modalDialog(title.id, form);
  const scope = from.closest('.chat-pane, #ai-settings') ?? document;
  const key = from.dataset.focusKey;

  function close(): void {
    if (!backdrop.isConnected) return;
    model.close();
    setOthersInert(backdrop, false);
    backdrop.remove();
    const opener = from.isConnected
      ? from
      : key &&
        scope.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(key)}"]`,
        );
    (
      opener ||
      scope.querySelector<HTMLElement>('.chat-input, #add-assistant-prompt')
    )?.focus();
  }

  async function submit(copy = false): Promise<void> {
    if (save.ariaBusy === 'true') return;
    if (!name.value.trim()) return invalid(name, 'Give the prompt a name.');
    const value = text.value.trim();
    if (!AssistantPromptText.safeParse(value).success)
      return invalid(text, 'Write a question with at most one {cursor} mark.');
    const ai =
      model.value === KEEP
        ? null
        : (assistantChoiceFrom(model.value) ?? { provider: 'claude' as const });
    const fields = { name: name.value, text: value, ai };
    save.ariaBusy = 'true';
    name.readOnly = text.readOnly = model.disabled = true;
    save.textContent = 'Saving…';
    try {
      await library.change(
        saved && !copy
          ? { ...saved, kind: 'edit', ...fields }
          : { kind: 'add', ...fields },
      );
      close();
    } catch (error) {
      problem.textContent = errorText(error);
      name.readOnly = text.readOnly = model.disabled = false;
      save.ariaBusy = 'false';
      save.textContent = 'Save';
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing)
      return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  document.body.append(backdrop);
  backdrop.hidden = false;
  setOthersInert(backdrop, true);
  name.focus();
  name.select();
  return close;
}

function promptModel(
  library: PromptLibrary,
  saved: AssistantPrompt | undefined,
) {
  const value = saved?.ai ? assistantValue(saved.ai) : KEEP;
  const choices = [
    { value: KEEP, text: 'Keep the current model' },
    ...library.models(),
  ];
  if (!choices.some((c) => c.value === value))
    choices.push({ value, text: value });
  return createPicker({ className: 'field', choices, value });
}

function field(label: string, control: HTMLElement) {
  control.id = uniqueId('prompt-field');
  control.addEventListener('input', () => showFieldProblem(control, ''));
  return el(
    'div',
    { className: 'ai-field' },
    el('label', { htmlFor: control.id, textContent: label }),
    control,
  );
}

function invalid(field: HTMLElement, words: string): void {
  showFieldProblem(field, words);
  field.focus();
}

function controls(
  library: PromptLibrary,
  saved: AssistantPrompt | undefined,
  question: string,
) {
  const title = el('h2', {
    id: uniqueId('prompt-title'),
    className: 'dialog-title',
    textContent: saved
      ? 'Edit prompt'
      : question
        ? 'Save as prompt'
        : 'Add prompt',
  });
  const name = el('input', {
    className: 'field',
    maxLength: MAX_PROMPT_NAME_CHARS,
    value:
      saved?.name ??
      question.split('\n', 1)[0]!.slice(0, MAX_PROMPT_NAME_CHARS),
  });
  const text = el('textarea', {
    className: 'field',
    rows: 6,
    value: question,
    maxLength: MAX_CONVERSATION_TEXT_CHARS,
  });
  const model = promptModel(library, saved);
  const problem = el('p', { className: 'field-problem', role: 'alert' });
  const save = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Save',
  });
  return { title, name, text, model, problem, save };
}
