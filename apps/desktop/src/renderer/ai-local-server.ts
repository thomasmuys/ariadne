import { LocalServerUrl, type LocalServer } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { el } from './dom.ts';
import { errorText } from './error-text.ts';

export interface LocalServerFormOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** The server's answer changed: its address, models or error. */
  onChange: () => void;
}

/**
 * The AI panel's settings for a model server on this computer: its address,
 * a check that it answers, and the models it has. Shown in place of the key
 * form when the provider is "On this computer".
 */
export function createLocalServerForm({
  api,
  onChange,
}: LocalServerFormOptions) {
  const input = el('input', {
    id: 'ai-server-input',
    // Not `url`: the browser's own check would block the form with its
    // own bubble, before this form can say what an address looks like.
    type: 'text',
    inputMode: 'url',
    autocomplete: 'off',
    spellcheck: false,
    placeholder: 'http://localhost:11434/v1',
  });
  const save = el('button', {
    type: 'submit',
    className: 'primary',
    textContent: 'Save and check',
  });
  const cancel = el('button', { type: 'button', textContent: 'Cancel' });
  const status = el('p', { className: 'ai-server-status' });
  status.setAttribute('role', 'status');
  const form = el(
    'form',
    { className: 'ai-key', hidden: true },
    el('label', { htmlFor: input.id, textContent: 'Model server address' }),
    input,
    el('div', { className: 'ai-row' }, save, cancel),
    status,
    el('p', {
      className: 'hint',
      textContent:
        'Ollama, LM Studio or another OpenAI-compatible server. It needs no key.',
    }),
  );
  /** Opens the form again once the server answers with models. */
  const button = el('button', {
    type: 'button',
    className: 'quiet small ai-key-button',
    hidden: true,
  });

  let server: LocalServer | undefined;
  let checking = false;
  /** Counts requests, so only the newest answer is shown. */
  let asked = 0;
  let shown = false;
  let forceForm = false;

  async function ask(work: () => Promise<LocalServer>): Promise<void> {
    const mine = ++asked;
    checking = true;
    render();
    let failure: string | undefined;
    try {
      const answer = await work();
      if (mine !== asked) return;
      server = answer;
      // Keep an address the user is still typing.
      if (document.activeElement !== input) input.value = answer.url;
      if (answer.error === null && answer.models.length > 0) forceForm = false;
    } catch (error) {
      if (mine !== asked) return;
      failure = errorText(error);
    }
    checking = false;
    render();
    if (failure === undefined) {
      onChange();
      return;
    }
    status.textContent = failure;
    status.classList.add('error');
  }

  /** Shows the form while the server has no models, or when asked to. */
  function render(): void {
    const ready = server?.error === null && server.models.length > 0;
    form.hidden = !shown || (ready && !forceForm);
    button.hidden = !shown || !form.hidden;
    cancel.hidden = !ready;
    save.setAttribute('aria-disabled', String(checking));
    status.textContent = statusText(server, checking);
    status.classList.toggle('error', !checking && !!server?.error);
    button.textContent = server ? `Server ${hostOf(server.url)}` : 'Server';
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (checking) return;
    const parsed = LocalServerUrl.safeParse(input.value);
    if (!parsed.success) {
      status.textContent =
        'That is not a server address. It looks like http://localhost:11434/v1.';
      status.classList.add('error');
      return;
    }
    void ask(() => api.call('ai.setLocalServer', { url: parsed.data }));
  });
  cancel.addEventListener('click', () => {
    if (server) input.value = server.url;
    forceForm = false;
    render();
    button.focus();
  });
  button.addEventListener('click', () => {
    forceForm = true;
    render();
    input.focus();
  });

  return {
    form,
    button,
    input,
    /** Asks the host for the server's models again. */
    refresh: () => ask(() => api.call('ai.localServer')),
    /** The models the server listed when last asked. */
    models: (): readonly string[] => server?.models ?? [],
    /** Shows or hides the form and its button, as the provider changes. */
    show(visible: boolean): void {
      shown = visible;
      render();
    },
  };
}

export type LocalServerForm = ReturnType<typeof createLocalServerForm>;

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : url;
}

/** What the server answered, in words for the user. */
function statusText(
  server: LocalServer | undefined,
  checking: boolean,
): string {
  if (checking) return 'Checking…';
  if (!server) return '';
  if (server.error !== null) return server.error;
  const count = server.models.length;
  if (count === 0)
    return 'The server answers but has no models yet. For Ollama, run: ollama pull llama3.2';
  return `Answers with ${count} ${count === 1 ? 'model' : 'models'}.`;
}
