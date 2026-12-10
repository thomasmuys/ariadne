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
  const { input, save, cancel, status, form, button } = formParts();

  let server: LocalServer | undefined;
  /** The request of a save the user started, while it is on its way. */
  let saving = 0;
  /** Counts requests, so only the newest answer is shown. */
  let asked = 0;
  let shown = false;
  let forceForm = false;
  /** The user changed the address and has not saved it yet. */
  let edited = false;

  /**
   * Asks the host about the server. Only a save the user started shows
   * "Checking…": background checks must not redraw under their click.
   */
  async function ask(
    work: () => Promise<LocalServer>,
    byUser = false,
  ): Promise<void> {
    const mine = ++asked;
    if (byUser) {
      saving = mine;
      render();
    }
    let failure: string | undefined;
    try {
      const answer = await work();
      if (mine !== asked) return;
      server = answer;
      if (!edited) input.value = answer.url;
      if (byUser && answer.error === null && answer.models.length > 0)
        forceForm = false;
    } catch (error) {
      if (mine !== asked) return;
      failure = errorText(error);
    }
    saving = 0;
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
    const checking = saving !== 0;
    const ready = server?.error === null && server.models.length > 0;
    form.hidden = !shown || (ready && !forceForm && !edited);
    button.hidden = !shown || !form.hidden;
    cancel.hidden = !ready;
    save.setAttribute('aria-disabled', String(checking));
    status.textContent = statusText(server, checking);
    status.classList.toggle('error', !checking && !!server?.error);
    button.textContent = server ? `Server ${hostOf(server.url)}` : 'Server';
  }

  input.addEventListener('input', () => {
    edited = input.value !== server?.url;
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving !== 0) return;
    const parsed = LocalServerUrl.safeParse(input.value);
    if (!parsed.success) {
      status.textContent =
        'That is not a server address. It looks like http://localhost:11434/v1.';
      status.classList.add('error');
      return;
    }
    edited = false;
    void ask(() => api.call('ai.setLocalServer', { url: parsed.data }), true);
  });
  cancel.addEventListener('click', () => {
    if (server) input.value = server.url;
    edited = false;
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
    /** Drops answers still on their way, when the panel closes. */
    cancel(): void {
      asked++;
      saving = 0;
    },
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

/** The form's elements, and the button that opens it again. */
function formParts() {
  const input = el('input', {
    id: 'ai-server-input',
    className: 'field',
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
  return { input, save, cancel, status, form, button };
}
