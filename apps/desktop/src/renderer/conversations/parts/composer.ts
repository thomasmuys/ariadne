import { PROVIDERS, type AssistantChoice } from '@ariadne/contracts';
import { el, option } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { providerGroups } from '../../project-ai.ts';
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
  const modelSelect = el('select', {
    // The Assistant view and the side panel each have one.
    id: `chat-model-${++composers}`,
    className: 'chat-model',
  });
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
 * Fills the model select: Claude on the user's own sign-in first, then
 * every provider from Settings > Assistant and keys, and selects `choice`. Only the model
 * asked for now shows under its own name when a list lacks it.
 */
function fillAssistantChoices(
  select: HTMLSelectElement,
  choice: AssistantChoice | undefined,
  localModels: readonly string[],
): void {
  const claude = CLAUDE_MODELS.map((m) => ({ id: m.id, label: m.label }));
  if (
    choice?.provider === 'claude' &&
    choice.model &&
    !claude.some((m) => m.id === choice.model)
  )
    claude.push({ id: choice.model, label: choice.model });
  select.replaceChildren(
    el(
      'optgroup',
      { label: 'Claude sign-in' },
      option("Claude Code's default", ''),
      ...claude.map((m) =>
        option(m.label, assistantValue({ provider: 'claude', model: m.id })),
      ),
    ),
    ...providerGroups(
      choice && choice.provider !== 'claude' ? choice : null,
      localModels,
    ),
  );
  // A picked option shows without its group: tell the two Claudes apart.
  for (const item of select.querySelectorAll<HTMLOptionElement>(
    'option[value^="anthropic:"]',
  ))
    item.textContent = `${item.textContent} (API key)`;
  select.value = assistantValue(choice);
}
