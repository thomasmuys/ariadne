import { PROVIDERS, type ProviderId } from '@ariadne/contracts';
import {
  createAiSubscriptions,
  type SubscriptionsApi,
} from './ai-subscriptions.ts';
import { promptSettings } from './conversations/prompt-settings.ts';
import { createLocalServerForm } from './ai-local-server.ts';
import { claudeModelList } from './claude-models.ts';
import { nameOf, onConnectionNames } from './connection-names.ts';
import { el } from './dom.ts';
import { createPicker, type Picker } from './picker/picker.ts';
import { AI_CHOICE_KEY, knownLabel, lastAiChoice } from './project-ai.ts';
import type { SettingsSection } from './settings/settings-section.ts';

export interface AiSettingsOptions {
  root: HTMLElement;
  api: SubscriptionsApi;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

export interface AiSettings {
  /** Checks every connection and asks for the local server's models. */
  refresh(): Promise<void>;
  /** Drops Claude Code's list still on its way: the section closed. */
  hide(): void;
}

/** Said once, after an update removed the API keys an older version kept. */
export const REMOVED_KEYS_TEXT =
  'Ariadne no longer uses API keys and has deleted the ones it had saved. It uses your subscriptions below instead.';

/**
 * Settings' AI section: the subscriptions Ariadne answers through (each
 * company's own signed-in tool, never an API key), the model that Mail and
 * projects without their own model use, and the address of a model server
 * on this computer.
 */
export function createAiSettings(options: AiSettingsOptions): AiSettings {
  const { root, api } = options;
  const storage = options.storage ?? localStorage;
  const { providerSelect, modelSelect, fields } = settingsParts();
  const subscriptions = createAiSubscriptions(api);
  const local = createLocalServerForm({ api, onChange: localChanged });
  const claude = claudeModelList(api, () => listChanged('claude'));
  const notice = el('p', {
    className: 'ai-notice',
    role: 'status',
    hidden: true,
  });
  root.replaceChildren(
    notice,
    subscriptions.element,
    el('h3', { className: 'ai-subs-title', textContent: 'Default model' }),
    fields,
    el('div', { className: 'ai-row' }, local.button),
    local.form,
    el('p', {
      className: 'hint',
      textContent:
        'Mail, and projects without a model of their own, use this. Claude models run on your Claude subscription through Claude Code.',
    }),
  );

  const start = lastAiChoice(storage);
  providerSelect.value = start.provider;
  fillModels(start.model);
  local.show(provider().id === 'local');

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
      : [...claude.models()];
    // A list may not have loaded yet, or may no longer have the model the
    // user saved: keep that one, by its own name. A default nobody picked
    // goes to the list's first.
    const saved =
      storage.getItem(AI_CHOICE_KEY) === null
        ? undefined
        : lastAiChoice(storage).model;
    if (
      selected &&
      selected === saved &&
      !models.some((m) => m.id === selected)
    )
      models.push({
        id: selected,
        label: knownLabel(selected),
      });
    modelSelect.setChoices(models.map((m) => ({ value: m.id, text: m.label })));
    modelSelect.value = models.some((m) => m.id === selected)
      ? selected!
      : (models[0]?.id ?? '');
  }

  /** A list came: show its models, keeping the one picked. */
  function listChanged(listed: ProviderId) {
    if (provider().id !== listed) return;
    if (document.activeElement === modelSelect) return;
    fillModels(modelSelect.value);
  }

  function localChanged() {
    listChanged('local');
  }

  function saveChoice() {
    if (!modelSelect.value) return;
    storage.setItem(
      AI_CHOICE_KEY,
      JSON.stringify({ provider: provider().id, model: modelSelect.value }),
    );
  }

  providerSelect.addEventListener('change', () => {
    fillModels();
    saveChoice();
    const isLocal = provider().id === 'local';
    local.show(isLocal);
    if (isLocal) void local.refresh();
  });
  modelSelect.addEventListener('change', saveChoice);
  // A list that came while the user was in the field shows once they leave.
  modelSelect.addEventListener('blur', () => listChanged(provider().id));

  return {
    hide: () => claude.drop(),
    async refresh() {
      api.call('ai.removedKeys').then(
        ({ removed }) => {
          // Said once: the host forgets it after this answer.
          if (removed) {
            notice.textContent = REMOVED_KEYS_TEXT;
            notice.hidden = false;
          }
        },
        () => {
          // The host is away: About says so.
        },
      );
      claude.load();
      await Promise.all([
        subscriptions.refresh(),
        provider().id === 'local' ? local.refresh() : undefined,
      ]);
    },
  };
}

/** The section's fields, before they do anything. */
function settingsParts() {
  const providerSelect = createPicker({ className: 'field' });
  providerSelect.id = 'ai-provider';
  // Each connection by the name the user gave it; what is picked stays.
  const name = () =>
    providerSelect.setChoices(
      PROVIDERS.map((p) => ({ value: p.id, text: nameOf(p.id) })),
    );
  name();
  onConnectionNames(name);
  const modelSelect = createPicker({ className: 'field' });
  modelSelect.id = 'ai-model';
  const field = (label: string, select: Picker) =>
    el(
      'div',
      { className: 'ai-field' },
      el('label', { htmlFor: select.id, textContent: label }),
      select,
    );
  return {
    providerSelect,
    modelSelect,
    fields: el(
      'div',
      { className: 'ai-settings' },
      field('Runs on', providerSelect),
      field('Model', modelSelect),
    ),
  };
}

/** Settings > Assistant and subscriptions. */
export const assistantSection: SettingsSection = {
  id: 'assistant',
  label: 'Assistant and subscriptions',
  group: 'AI',
  keywords: [
    'ai',
    'subscription',
    'sign in',
    'claude',
    'codex',
    'gemini',
    'api key',
    'model',
    'saved prompts',
    'ollama',
    'local',
    'connection',
    'name',
    'installed',
    'version',
    'test',
    'antigravity',
    'copilot',
    'github',
  ],
  settings: [
    {
      label: 'Connections',
      help: 'Sign in to Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot CLI or a local model server.',
      keywords: ['subscription', 'sign in', 'login', 'account', 'install'],
      anchor: 'ai-connections',
    },
    {
      label: 'Add connection',
      help: 'Another sign-in of the same tool, such as a work account.',
      keywords: ['account', 'second', 'work'],
      anchor: 'ai-add-connection',
    },
    {
      label: 'Name in model pickers',
      help: 'Rename a connection as model pickers show it.',
      keywords: ['rename'],
      anchor: 'ai-connections',
    },
    {
      label: 'Saved prompts',
      help: 'Save a question to use again in the assistant.',
      keywords: ['question', 'slash'],
      anchor: 'add-assistant-prompt',
    },
    {
      label: 'Default model',
      help: 'Which tool and model the assistant runs on.',
      keywords: ['provider', 'runs on'],
      anchor: 'ai-provider',
    },
    {
      label: 'Model server',
      help: 'Pick Local model server under Runs on, then its address.',
      keywords: ['ollama', 'lm studio', 'local', 'address'],
      anchor: 'ai-provider',
    },
  ],
  mount(root, context) {
    const { api } = context;
    const holder = el('div', { id: 'ai-settings' });
    root.append(holder);
    const ai = createAiSettings({ root: holder, api });
    const prompts = promptSettings(holder, context);
    // Sign-ins can change in a terminal at any time: ask on every showing.
    return {
      show: () => void ai.refresh(),
      hide: () => {
        ai.hide();
        prompts.hide();
      },
    };
  },
};
