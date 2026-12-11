import {
  PROVIDERS,
  type AddedConnection,
  type AssistantChoice,
  type ConnectionId,
  type RunModel,
} from '@ariadne/contracts';
import {
  addedConnections,
  modelVia,
  nameOf,
  onConnectionNames,
} from '../../connection-names.ts';
import { el } from '../../dom.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { modelChoices } from '../../project-ai.ts';
import {
  assistantChoiceFrom,
  assistantValue,
} from '../state/assistant-choice.ts';
import { createConnectionNote, markConnections } from './connection-note.ts';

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
  /** The models Codex lists, offered after its own default. */
  setCodexModels(models: readonly RunModel[]): void;
}

/** Claude Code's own choice of model, when the user picks none. */
const DEFAULT_MODEL = 'Default model';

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
  openConnection,
}: {
  /** Sends `text` for `ai` to answer; resolves true once the host has it. */
  send(text: string, ai: AssistantChoice | undefined): Promise<boolean>;
  stop(): void;
  /** What the box is for, such as "Ask about your workspace". */
  label: string;
  /** Shows connection `id`'s row in Settings. */
  openConnection(id: ConnectionId): void;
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
  let models: OfferedModels = { local: [], codex: [] };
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
    fillAssistantChoices(modelSelect, picked, models);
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
  const note = createConnectionNote(modelSelect, openConnection, fill);
  fill(undefined);
  // A renamed connection shows its new name; what is picked stays.
  onConnectionNames(() => fill('keep'));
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
    setCodexModels(codex) {
      if (sameList(codex, models.codex, sameModel)) return;
      models = { ...models, codex };
      fill('keep');
    },
  };
}

/** The models the tools and servers list, which the picker offers. */
interface OfferedModels {
  local: readonly string[];
  codex: readonly RunModel[];
}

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
 * Fills the model picker with every connection's models, under its name:
 * Claude on the user's own sign-in first, with Claude Code's own default,
 * then Codex on their ChatGPT sign-in, with Codex's own default, then
 * Gemini CLI on their Google sign-in and Copilot CLI on their GitHub
 * Copilot sign-in, each with its own default, then the local server's
 * models, and picks `choice`. Only the model asked
 * for now shows under its own name when a list lacks it.
 */
function fillAssistantChoices(
  picker: Picker,
  choice: AssistantChoice | undefined,
  models: OfferedModels,
): void {
  const asked =
    choice?.provider === 'claude' || choice?.provider === 'local'
      ? choice
      : undefined;
  const others = modelChoices(
    asked?.model ? { provider: asked.provider, model: asked.model } : null,
    models.local,
  );
  const claude = others.filter((c) => c.value.startsWith('claude:'));
  const local = others.filter((c) => !c.value.startsWith('claude:'));
  picker.setChoices(
    markConnections([
      {
        value: '',
        text: DEFAULT_MODEL,
        group: nameOf('claude'),
        shown: modelVia(DEFAULT_MODEL, 'claude'),
      },
      ...claude,
      ...codexChoices(choice, models.codex),
      ...acpChoices(choice),
      ...addedConnections().flatMap((connection) =>
        addedChoices(connection, models.codex),
      ),
      ...local,
    ]),
  );
  picker.value = assistantValue(choice);
}

/**
 * Gemini CLI's own default, on the Google sign-in, and Copilot CLI's, on
 * the GitHub Copilot sign-in. Antigravity CLI is offered only to a
 * conversation that already uses it, until its own tools are known to stay
 * off on the real program (see the host's acp-agents).
 */
function acpChoices(choice: AssistantChoice | undefined): PickerChoice[] {
  const providers: ('gemini' | 'copilot' | 'antigravity')[] =
    choice?.provider === 'antigravity'
      ? ['gemini', 'copilot', 'antigravity']
      : ['gemini', 'copilot'];
  return providers.map((provider) => ({
    value: assistantValue({ provider }),
    text: DEFAULT_MODEL,
    group: nameOf(provider),
    shown: modelVia(DEFAULT_MODEL, provider),
  }));
}

/** Codex's own default, then the models it lists, on the ChatGPT sign-in. */
function codexChoices(
  choice: AssistantChoice | undefined,
  models: readonly RunModel[],
): PickerChoice[] {
  const listed = [...models];
  if (
    choice?.provider === 'codex' &&
    choice.model &&
    !models.some((m) => m.id === choice.model)
  )
    listed.push({ id: choice.model, label: choice.model });
  return [{ id: undefined, label: DEFAULT_MODEL }, ...listed].map((m) => ({
    value: assistantValue({
      provider: 'codex',
      ...(m.id ? { model: m.id } : {}),
    }),
    text: m.label,
    group: nameOf('codex'),
    shown: modelVia(m.label, 'codex'),
  }));
}

/**
 * A connection the user added (another sign-in of the same tool): its
 * tool's own default, then the models it offers there.
 */
function addedChoices(
  connection: AddedConnection,
  codexModels: readonly RunModel[],
): PickerChoice[] {
  const { id, harness } = connection;
  const listed: readonly { id: string; label: string }[] =
    harness === 'claude'
      ? (PROVIDERS.find((provider) => provider.id === 'claude')?.models ?? [])
      : harness === 'codex'
        ? codexModels
        : [];
  return [{ id: undefined, label: DEFAULT_MODEL }, ...listed].map((m) => ({
    // As `assistantValue` writes a choice on an added connection.
    value: `${id}:${m.id ?? ''}`,
    text: m.label,
    group: nameOf(id),
    shown: modelVia(m.label, id),
  }));
}
