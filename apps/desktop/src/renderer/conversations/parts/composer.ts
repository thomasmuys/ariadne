import { PROVIDERS, type AssistantChoice } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { providerChoices } from '../../project-ai.ts';
import {
  assistantChoiceFrom,
  assistantValue,
} from '../state/assistant-choice.ts';

export interface Composer {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  /** Shows Send, or Stop while the open conversation answers. */
  render(state: { answering: boolean; connected: boolean }): void;
  /**
   * Picks who answers; undefined for Claude Code's own default. A model
   * the list lacks is added under its own name.
   */
  useChoice(choice: AssistantChoice | undefined): void;
  /** The models the local server lists, offered after the providers'. */
  setLocalModels(models: readonly string[]): void;
}

/** The Claude models the sign-in offers, after Claude Code's own default. */
const CLAUDE_MODELS =
  PROVIDERS.find((provider) => provider.id === 'anthropic')?.models ?? [];

/** Composers made so far, for ids that differ. */
let composers = 0;

/**
 * Where the user asks. Enter sends and Shift+Enter starts a new line. What
 * is typed is only cleared once the host has the question, and only if it
 * was not changed meanwhile.
 */
export function createComposer({
  send,
  stop,
  label,
}: {
  /** Sends `text` for `ai` to answer; resolves true once the host has it. */
  send(text: string, ai: AssistantChoice | undefined): Promise<boolean>;
  stop(): void;
  /** What the box is for, such as "Ask about your workspace". */
  label: string;
}): Composer {
  const input = el('textarea', {
    className: 'chat-input',
    rows: 3,
    placeholder: `${label} (Shift+Enter for a new line)`,
  });
  input.setAttribute('aria-label', label);
  const button = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Send',
  });
  const modelSelect = createPicker({ className: 'field chat-model' });
  // The Assistant view and the side panel each have one.
  modelSelect.id = `chat-model-${++composers}`;
  let localModels: readonly string[] = [];
  /**
   * A refill held back while the user is in the picker: rebuilding the
   * options would close it under them. `keep` keeps what is picked then.
   */
  let held: { choice: AssistantChoice | undefined | 'keep' } | undefined;
  const fill = (choice: AssistantChoice | undefined | 'keep') => {
    if (document.activeElement === modelSelect) {
      held = { choice };
      return;
    }
    const picked =
      choice === 'keep' ? assistantChoiceFrom(modelSelect.value) : choice;
    fillAssistantChoices(modelSelect, picked, localModels);
  };
  // What the user picks meanwhile wins over a held choice.
  modelSelect.addEventListener('change', () => {
    if (held) held.choice = 'keep';
  });
  modelSelect.addEventListener('blur', () => {
    const refill = held;
    held = undefined;
    if (refill) fill(refill.choice);
  });
  fill(undefined);
  const element = el(
    'form',
    { className: 'chat-ask' },
    input,
    el(
      'div',
      { className: 'chat-ask-row' },
      el('label', { htmlFor: modelSelect.id, textContent: 'Model' }),
      modelSelect,
      button,
    ),
  );
  let answering = false;
  let sending = false;
  let shown = { answering: false, connected: false };
  // A press that began on Stop must not end on Send when the reply ends.
  const guard = holdWhilePressed(element, () => draw());

  function draw(): void {
    if (guard.held()) return;
    answering = shown.answering;
    button.textContent = answering ? 'Stop' : 'Send';
    button.disabled = sending || !shown.connected;
    // The model of a reply on its way stays as it was.
    modelSelect.disabled = answering;
  }

  async function submit(): Promise<void> {
    if (answering) {
      stop();
      return;
    }
    const text = input.value.trim();
    if (!text || sending) return;
    sending = true;
    button.disabled = true;
    try {
      const ai = assistantChoiceFrom(modelSelect.value);
      if ((await send(text, ai)) && input.value.trim() === text)
        input.value = '';
    } finally {
      sending = false;
      button.disabled = false;
    }
  }

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!answering) void submit();
    }
  });

  return {
    element,
    input,
    render(state) {
      shown = state;
      draw();
    },
    useChoice: fill,
    setLocalModels(models) {
      if (
        models.length === localModels.length &&
        models.every((model, i) => model === localModels[i])
      )
        return;
      localModels = models;
      // What is picked now stays picked.
      fill('keep');
    },
  };
}

/**
 * Fills the model picker: Claude on the user's own sign-in first, then
 * every provider from Settings > Assistant and keys, and picks `choice`. Only the model
 * asked for now shows under its own name when a list lacks it.
 */
function fillAssistantChoices(
  picker: Picker,
  choice: AssistantChoice | undefined,
  localModels: readonly string[],
): void {
  const group = 'Claude sign-in';
  const claude: PickerChoice[] = CLAUDE_MODELS.map((m) => ({
    value: assistantValue({ provider: 'claude', model: m.id }),
    text: m.label,
    group,
  }));
  if (
    choice?.provider === 'claude' &&
    choice.model &&
    !CLAUDE_MODELS.some((m) => m.id === choice.model)
  )
    claude.push({ value: assistantValue(choice), text: choice.model, group });
  const providers = providerChoices(
    choice && choice.provider !== 'claude' ? choice : null,
    localModels,
  ).flatMap(({ label, models }) =>
    models.map((m) => ({
      ...m,
      // A picked choice shows without its group: tell the two Claudes apart.
      text: m.value.startsWith('anthropic:') ? `${m.text} (API key)` : m.text,
      group: label,
    })),
  );
  picker.setChoices([
    { value: '', text: "Claude Code's default", group },
    ...claude,
    ...providers,
  ]);
  picker.value = assistantValue(choice);
}
