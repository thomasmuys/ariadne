import { PROVIDERS } from '@ariadne/contracts';
import { el, option } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';

export interface Composer {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  /** Shows Send, or Stop while the open conversation answers. */
  render(state: { answering: boolean; connected: boolean }): void;
  /**
   * Picks the Claude model to ask with; undefined for Claude Code's own
   * default. A model the list lacks is added under its own name.
   */
  useModel(model: string | undefined): void;
}

/** The Claude models chat offers, after Claude Code's own default. */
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
  /** Sends `text` for `model` to answer; resolves true once the host has it. */
  send(text: string, model: string | undefined): Promise<boolean>;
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
  const modelSelect = el(
    'select',
    // The Assistant view and the side panel each have one.
    { id: `chat-model-${++composers}`, className: 'chat-model' },
    option("Claude Code's default", ''),
    ...CLAUDE_MODELS.map((model) => option(model.label, model.id)),
  );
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
      const model = modelSelect.value || undefined;
      if ((await send(text, model)) && input.value.trim() === text)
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
    useModel(model) {
      // Only the model asked for now stays when the list lacks it.
      modelSelect.querySelector('[data-extra]')?.remove();
      if (
        model &&
        ![...modelSelect.options].some((item) => item.value === model)
      ) {
        const extra = option(model, model);
        extra.dataset.extra = 'true';
        modelSelect.append(extra);
      }
      modelSelect.value = model ?? '';
    },
  };
}
