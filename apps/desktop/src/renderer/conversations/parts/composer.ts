import { el } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';

export interface Composer {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  /** Shows Send, or Stop while the open conversation answers. */
  render(state: { answering: boolean; connected: boolean }): void;
}

/**
 * Where the user asks. Enter sends and Shift+Enter starts a new line. What
 * is typed is only cleared once the host has the question, and only if it
 * was not changed meanwhile.
 */
export function createComposer({
  send,
  stop,
}: {
  /** Sends `text`; resolves true once the host has it. */
  send(text: string): Promise<boolean>;
  stop(): void;
}): Composer {
  const input = el('textarea', {
    className: 'chat-input',
    rows: 3,
    placeholder: 'Ask about your workspace (Shift+Enter for a new line)',
  });
  input.setAttribute('aria-label', 'Ask about your workspace');
  const button = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Send',
  });
  const element = el('form', { className: 'chat-ask' }, input, button);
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
      if ((await send(text)) && input.value.trim() === text) input.value = '';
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
  };
}
