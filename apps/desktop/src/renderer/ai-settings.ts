import { PROVIDERS, type ProviderStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { createLocalServerForm } from './ai-local-server.ts';
import { el } from './dom.ts';
import { createPicker, type Picker } from './picker/picker.ts';
import { errorText } from './error-text.ts';
import { AI_CHOICE_KEY, lastAiChoice } from './project-ai.ts';
import type { SettingsSection } from './settings/settings-section.ts';

export interface AiSettingsOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  onError(error: unknown): void;
}

export interface AiSettings {
  /** Asks the host which providers have a key, and the local server's models. */
  refresh(): Promise<void>;
}

/**
 * Settings' AI section: the provider and model that Mail and projects
 * without their own model use, each provider's API key, and the address of
 * a model server on this computer. The assistant itself answers through
 * the Claude Code sign-in.
 */
export function createAiSettings(options: AiSettingsOptions): AiSettings {
  const { root, api, onError } = options;
  const storage = options.storage ?? localStorage;
  const parts = settingsParts();
  const { providerSelect, modelSelect, keyForm, keyInput, keyButton } = parts;
  const local = createLocalServerForm({ api, onChange: localChanged });
  root.replaceChildren(
    parts.fields,
    el('div', { className: 'ai-row' }, keyButton, local.button),
    keyForm,
    local.form,
    el('p', {
      className: 'hint',
      textContent:
        'Mail, and projects without a model of their own, use this. The assistant uses your Claude Code sign-in.',
    }),
  );

  let statuses: ProviderStatus[] = [];
  /** Bumped by every read of the key statuses and every key saved. */
  let statusSequence = 0;
  const start = lastAiChoice(storage);
  providerSelect.value = start.provider;
  fillModels(start.model);

  function provider() {
    return (
      PROVIDERS.find((p) => p.id === providerSelect.value) ?? PROVIDERS[0]!
    );
  }

  /** Lists the provider's models, keeping `selected` when it is one of them. */
  function fillModels(selected?: string) {
    const isLocal = provider().id === 'local';
    const models = isLocal
      ? local.models().map((id) => ({ id, label: id }))
      : [...provider().models];
    // The local list may not have loaded yet: keep the model asked for.
    if (isLocal && selected && !models.some((m) => m.id === selected))
      models.push({ id: selected, label: selected });
    modelSelect.setChoices(models.map((m) => ({ value: m.id, text: m.label })));
    modelSelect.value = models.some((m) => m.id === selected)
      ? selected!
      : (models[0]?.id ?? '');
  }

  /** The local server answered: list its models, keeping the one picked. */
  function localChanged() {
    if (provider().id !== 'local') return;
    if (document.activeElement === modelSelect) return;
    fillModels(modelSelect.value);
  }

  function saveChoice() {
    if (!modelSelect.value) return;
    storage.setItem(
      AI_CHOICE_KEY,
      JSON.stringify({ provider: provider().id, model: modelSelect.value }),
    );
  }

  /** Shows the key form when the provider has no key yet. */
  function renderKey(forceForm = false) {
    const isLocal = provider().id === 'local';
    local.show(isLocal);
    const status = statuses.find((s) => s.id === provider().id);
    const hasKey = status?.hasKey === true;
    // A local server needs no key: its own form stands in for this one.
    keyForm.hidden = isLocal || (hasKey && !forceForm);
    parts.keyLabel.textContent = `${provider().label} API key`;
    keyInput.placeholder = hasKey ? `Ends in ${status.keyHint ?? ''}` : '';
    parts.keyRemove.hidden = !hasKey;
    parts.keyCancel.hidden = !hasKey;
    keyButton.textContent = `Key ••••${status?.keyHint ?? ''}`;
    keyButton.hidden = !hasKey || isLocal;
  }

  async function setKey(key: string | null) {
    const id = provider().id;
    if (id === 'local') return;
    try {
      const status = await api.call('ai.setKey', { provider: id, key });
      // A read asked before this save is older than it.
      statusSequence += 1;
      statuses = [...statuses.filter((s) => s.id !== status.id), status];
      keyInput.value = '';
      renderKey();
    } catch (error) {
      onError(new Error(`That key was not saved: ${errorText(error)}`));
    }
  }

  providerSelect.addEventListener('change', () => {
    fillModels();
    saveChoice();
    renderKey();
    if (provider().id === 'local') void local.refresh();
  });
  modelSelect.addEventListener('change', saveChoice);
  keyButton.addEventListener('click', () => {
    renderKey(true);
    keyInput.focus();
  });
  parts.keyCancel.addEventListener('click', () => {
    keyInput.value = '';
    renderKey();
    keyButton.focus();
  });
  keyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const key = keyInput.value.trim();
    if (key) void setKey(key);
  });
  parts.keyRemove.addEventListener('click', () => void setKey(null));

  renderKey();
  return {
    async refresh() {
      const sequence = ++statusSequence;
      try {
        const answer = await api.call('ai.providers');
        if (sequence !== statusSequence) return;
        statuses = answer;
      } catch {
        // The host is away: About says so, and the next opening asks again.
        return;
      }
      // A key form the user opened or is typing in stays on screen.
      if (!keyForm.contains(document.activeElement) && !keyInput.value)
        renderKey();
      if (provider().id === 'local') await local.refresh();
    },
  };
}

/** The section's fields and buttons, before they do anything. */
function settingsParts() {
  const providerSelect = createPicker({
    className: 'field',
    choices: PROVIDERS.map((p) => ({ value: p.id, text: p.label })),
  });
  providerSelect.id = 'ai-provider';
  const modelSelect = createPicker({ className: 'field' });
  modelSelect.id = 'ai-model';
  const field = (label: string, select: Picker) =>
    el(
      'div',
      { className: 'ai-field' },
      el('label', { htmlFor: select.id, textContent: label }),
      select,
    );
  const keyLabel = el('label', { htmlFor: 'ai-key-input' });
  const keyInput = el('input', {
    id: 'ai-key-input',
    className: 'field',
    type: 'password',
    autocomplete: 'off',
    spellcheck: false,
  });
  const keyRemove = el('button', {
    type: 'button',
    textContent: 'Remove key',
    hidden: true,
  });
  const keyCancel = el('button', {
    type: 'button',
    textContent: 'Cancel',
    hidden: true,
  });
  const keyForm = el(
    'form',
    { className: 'ai-key', hidden: true },
    keyLabel,
    keyInput,
    el(
      'div',
      { className: 'ai-row' },
      el('button', {
        type: 'submit',
        className: 'primary',
        textContent: 'Save key',
      }),
      keyRemove,
      keyCancel,
    ),
    el('p', {
      className: 'hint',
      textContent:
        'Kept on this computer by Ariadne and only sent to that provider.',
    }),
  );
  return {
    providerSelect,
    modelSelect,
    fields: el(
      'div',
      { className: 'ai-settings' },
      field('Provider', providerSelect),
      field('Model', modelSelect),
    ),
    keyLabel,
    keyInput,
    keyRemove,
    keyCancel,
    keyForm,
    keyButton: el('button', {
      type: 'button',
      className: 'quiet small ai-key-button',
    }),
  };
}

/** Settings > Assistant and keys. */
export const assistantSection: SettingsSection = {
  id: 'assistant',
  label: 'Assistant and keys',
  group: 'AI',
  keywords: ['ai', 'api key', 'model', 'provider', 'ollama', 'local'],
  mount(root, { api, onError }) {
    const holder = el('div', { id: 'ai-settings' });
    root.append(holder);
    const ai = createAiSettings({ root: holder, api, onError });
    // Keys are kept by the host, so it says which providers have one.
    return { show: () => void ai.refresh() };
  },
};
