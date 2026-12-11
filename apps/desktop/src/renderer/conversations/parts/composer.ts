import {
  onIdentity,
  OWN_CONNECTIONS,
  type AssistantChoice,
  type ConnectionId,
  type RunModel,
} from '@ariadne/contracts';
import { modelVia, nameOf, onConnectionNames } from '../../connection-names.ts';
import { connectionIn, onIdentities } from '../../identities/identity-setup.ts';
import { el } from '../../dom.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { modelChoices } from '../../project-ai.ts';
import {
  assistantChoiceFrom,
  assistantValue,
} from '../state/assistant-choice.ts';
import {
  createConnectionNote,
  markConnections,
  type ProjectOf,
} from './connection-note.ts';

/** The tools whose own lists of models the picker offers. */
export const LISTING_TOOLS = ['codex', 'copilot'] as const;
export type ListingTool = (typeof LISTING_TOOLS)[number];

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
  /** The models Codex or Copilot CLI lists, offered after its own default. */
  setToolModels(tool: ListingTool, models: readonly RunModel[]): void;
  /** Names each tool again, after the project or its identity changed. */
  rename(): void;
}

/** Claude Code's own choice of model, when the user picks none. */
const DEFAULT_MODEL = 'Default model';

/** Composers made so far, for ids that differ. */
let composers = 0;

/** The box, the Send button and the model picker, unwired. */
function composerControls(label: string) {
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
  return { input, button, modelSelect };
}

/**
 * Where the user asks. Enter sends and Shift+Enter starts a new line. What
 * is typed is only cleared once the host has the question, and only if it
 * was not changed meanwhile.
 */
export function createComposer({
  send,
  stop,
  label,
  openConnection,
  project = () => undefined,
}: {
  /** Sends `text` for `ai` to answer; resolves true once the host has it. */
  send(text: string, ai: AssistantChoice | undefined): Promise<boolean>;
  stop(): void;
  /** What the box is for, such as "Ask about your workspace". */
  label: string;
  /** Shows connection `id`'s row in Settings. */
  openConnection(id: ConnectionId): void;
  /** The chosen project, whose identity's connections answer. */
  project?: ProjectOf | undefined;
}): Composer {
  const { input, button, modelSelect } = composerControls(label);
  let models: OfferedModels = { local: [], codex: [], copilot: [] };
  /**
   * A refill held back while the user is in the picker: rebuilding the
   * options would close it under them. `keep` keeps what is picked then.
   */
  let held: { choice: AssistantChoice | undefined | 'keep' } | undefined;
  const fill = (choice: AssistantChoice | undefined | 'keep') => {
    if (document.activeElement === modelSelect) {
      // A choice asked for while held outlasts a later `keep`.
      held = { choice: choice === 'keep' && held ? held.choice : choice };
      return;
    }
    const picked =
      choice === 'keep' ? assistantChoiceFrom(modelSelect.value) : choice;
    fillAssistantChoices(modelSelect, picked, models, project);
    note.show();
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
  const note = createConnectionNote(modelSelect, openConnection, fill, project);
  fill(undefined);
  // A renamed connection shows its new name; what is picked stays.
  onConnectionNames(() => fill('keep'));
  onIdentities(() => fill('keep'));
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
    note.element,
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
    setLocalModels(local) {
      if (sameList(local, models.local, (a, b) => a === b)) return;
      models = { ...models, local };
      // What is picked now stays picked.
      fill('keep');
    },
    setToolModels(tool, listed) {
      if (sameList(listed, models[tool], sameModel)) return;
      models = { ...models, [tool]: listed };
      fill('keep');
    },
    rename: () => fill('keep'),
  };
}

/** The models the tools and servers list, which the picker offers. */
type OfferedModels = { local: readonly string[] } & Record<
  ListingTool,
  readonly RunModel[]
>;

const sameModel = (a: RunModel, b: RunModel) =>
  a.id === b.id && a.label === b.label;

function sameList<T>(
  a: readonly T[],
  b: readonly T[],
  same: (x: T, y: T) => boolean,
): boolean {
  return a.length === b.length && a.every((item, i) => same(item, b[i] as T));
}

/**
 * Fills the model picker with every tool's models, each under the name of
 * the connection the identity of `project` picks for it: Claude on the
 * user's own sign-in first, with Claude Code's own default, then Codex on
 * their ChatGPT sign-in, with Codex's own default, then Gemini CLI on
 * their Google sign-in with its own default, then Copilot CLI on their
 * GitHub Copilot sign-in, with its own default and the models it lists,
 * then the local server's models, and picks `choice`. Only the model asked
 * for now shows under its own name when a list lacks it.
 */
function fillAssistantChoices(
  picker: Picker,
  choice: AssistantChoice | undefined,
  models: OfferedModels,
  project: ProjectOf,
): void {
  // The identity picks the connection, so a choice names only its tool.
  const asked = choice && onIdentity(choice, { connections: OWN_CONNECTIONS });
  const named = (provider: Exclude<AssistantChoice['provider'], 'local'>) =>
    connectionIn(project(), provider);
  const claudeModels =
    asked?.provider === 'claude' || asked?.provider === 'local'
      ? asked
      : undefined;
  const others = modelChoices(
    claudeModels?.model
      ? { provider: claudeModels.provider, model: claudeModels.model }
      : null,
    models.local,
  );
  const claude = others
    .filter((c) => c.value.startsWith('claude:'))
    .map((c) => ({
      ...c,
      group: nameOf(named('claude')),
      shown: modelVia(c.text, named('claude')),
    }));
  const local = others.filter((c) => !c.value.startsWith('claude:'));
  picker.setChoices(
    markConnections(
      [
        {
          value: '',
          text: DEFAULT_MODEL,
          group: nameOf(named('claude')),
          shown: modelVia(DEFAULT_MODEL, named('claude')),
        },
        ...claude,
        ...listedChoices('codex', asked, models.codex, named('codex')),
        ...acpChoices(asked, named, models.copilot),
        ...local,
      ],
      project,
    ),
  );
  picker.value = assistantValue(asked);
}

/**
 * Gemini CLI's own default, on the Google sign-in, then Copilot CLI's and
 * the models it lists, on the GitHub Copilot sign-in. Antigravity CLI is
 * offered only to a conversation that already uses it, until its own tools
 * are known to stay off on the real program (see the host's acp-agents).
 */
function acpChoices(
  choice: AssistantChoice | undefined,
  named: (provider: 'gemini' | 'copilot' | 'antigravity') => ConnectionId,
  copilotModels: readonly RunModel[],
): PickerChoice[] {
  const defaultOf = (provider: 'gemini' | 'antigravity') => ({
    value: assistantValue({ provider }),
    text: DEFAULT_MODEL,
    group: nameOf(named(provider)),
    shown: modelVia(DEFAULT_MODEL, named(provider)),
  });
  return [
    defaultOf('gemini'),
    ...listedChoices('copilot', choice, copilotModels, named('copilot')),
    ...(choice?.provider === 'antigravity' ? [defaultOf('antigravity')] : []),
  ];
}

/**
 * A tool's own default, then the models it lists, on its connection. Only
 * the model asked for now shows under its own name when the list lacks it.
 */
function listedChoices(
  tool: ListingTool,
  choice: AssistantChoice | undefined,
  models: readonly RunModel[],
  connection: ConnectionId,
): PickerChoice[] {
  const listed = [...models];
  if (
    choice?.provider === tool &&
    choice.model &&
    !models.some((m) => m.id === choice.model)
  )
    listed.push({ id: choice.model, label: choice.model });
  return [{ id: undefined, label: DEFAULT_MODEL }, ...listed].map((m) => ({
    value: assistantValue({
      provider: tool,
      ...(m.id ? { model: m.id } : {}),
    }),
    text: m.label,
    group: nameOf(connection),
    shown: modelVia(m.label, connection),
  }));
}
