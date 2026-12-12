import {
  CLAUDE_MODELS,
  onIdentity,
  OWN_CONNECTIONS,
  seesPictures,
  type AssistantChoice,
  type AttachmentInput,
  type ConnectionId,
  type ConversationMessage,
  type RunModel,
} from '@ariadne/contracts';
import type { PromptLibrary } from '../prompt-library.ts';
import type { RetryModel } from './answer-bar.ts';
import {
  createComposerEdit,
  type ComposerEdit,
  type Replacing,
} from './edit-bar.ts';
import type { ReplyChangesOptions } from './reply-changes.ts';
import type { AriadneBridge } from '../../../ipc.ts';
import { modelVia, nameOf, onConnectionNames } from '../../connection-names.ts';
import { connectionIn, onIdentities } from '../../identities/identity-setup.ts';
import { el } from '../../dom.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { didAction } from '../../tips/actions.ts';
import { modelChoices } from '../../project-ai.ts';
import { sameModels } from '../../claude-models.ts';
import {
  assistantChoiceFrom,
  assistantValue,
} from '../state/assistant-choice.ts';
import {
  createComposerAttach,
  type ComposerAttach,
} from './composer-attach.ts';
import {
  createConnectionNote,
  markConnections,
  type ProjectOf,
} from './connection-note.ts';

/** The tools whose own lists of models the picker offers. */
export const LISTING_TOOLS = ['claude', 'codex', 'gemini', 'copilot'] as const;
export type ListingTool = (typeof LISTING_TOOLS)[number];

export interface Composer {
  readonly element: HTMLElement;
  readonly input: HTMLTextAreaElement;
  choices(): readonly PickerChoice[];
  closeMenu(): void;
  /**
   * Shows Send, or Stop while the open conversation answers, and while a
   * question is edited, what sending it replaces.
   */
  render(state: {
    answering: boolean;
    connected: boolean;
    replacing?: Replacing | undefined;
    /** The connection whose problem the last answer shows: the note keeps quiet. */
    problemShown?: ConnectionId | undefined;
  }): void;
  /**
   * Puts `question` and what it carried in the box to change it; what was
   * there comes back after sending or on Cancel.
   */
  edit(question: ConversationMessage): void;
  /** The question being edited, if any. */
  readonly editing: number | undefined;
  /** Stops editing, putting back what was in the box. */
  cancelEdit(): void;
  /**
   * The question being edited is no longer the last (another window asked
   * or edited): editing ends, keeping what is typed to send as a new one.
   * An edit being sent ends on its own.
   */
  questionGone(): void;
  /** The models the picker offers, for Retry's menu. */
  models(): RetryModel[];
  /** Who gave an answer, as the picker names that model. */
  modelName(ai: AssistantChoice | null): string | undefined;
  /**
   * Picks who answers; undefined for Claude Code's own default. A model
   * the list lacks is added under its own name.
   */
  useChoice(choice: AssistantChoice | undefined): void;
  /** The models the local server lists, offered after the providers'. */
  setLocalModels(models: readonly string[]): void;
  /** The models a tool lists, offered after its own default. */
  setToolModels(tool: ListingTool, models: readonly RunModel[]): void;
  /** Names each tool again, after the project or its identity changed. */
  rename(): void;
}

const hasModifier = (event: KeyboardEvent) =>
  event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;

/**
 * Esc ends an edit, and ↑ in an empty box edits the last question; true
 * when the key was used.
 */
function editKey(
  event: KeyboardEvent,
  edit: ComposerEdit,
  editLast: () => boolean,
): boolean {
  if (event.key === 'Escape' && edit.editing !== undefined) {
    edit.cancel();
    return true;
  }
  const input = event.currentTarget as HTMLTextAreaElement;
  const used =
    event.key === 'ArrowUp' &&
    !input.value &&
    edit.editing === undefined &&
    !hasModifier(event) &&
    editLast();
  if (used) didAction('question-edit-key-used');
  return used;
}

/** The edit bar, chips, box, attach controls, model picker and Send, in order. */
function layOut(
  form: HTMLFormElement,
  parts: {
    edit: ComposerEdit;
    attach: ComposerAttach;
    input: HTMLTextAreaElement;
    modelSelect: Picker;
    button: HTMLButtonElement;
    note: { element: HTMLElement };
  },
): void {
  const { edit, attach, input, modelSelect, button, note } = parts;
  form.append(
    edit.bar.element,
    attach.attachments.element,
    attach.mention.element,
    input,
    el(
      'div',
      { className: 'chat-ask-row' },
      ...attach.controls,
      el('span', { className: 'chat-ask-gap' }),
      el('label', { htmlFor: modelSelect.id, textContent: 'Model' }),
      modelSelect,
      button,
    ),
    note.element,
  );
}

/** The picker's models that can be picked, for Retry's menu. */
function retryModels(picker: Picker): RetryModel[] {
  return picker.choices
    .filter((choice) => !choice.disabled)
    .map((choice) => ({
      // The picker's empty value is Claude Code's own default.
      ai: assistantChoiceFrom(choice.value) ?? { provider: 'claude' },
      label: choice.text,
      group: choice.group,
    }));
}

/** Who gave an answer, as the picker names that model once picked. */
function modelName(
  picker: Picker,
  ai: AssistantChoice | null,
): string | undefined {
  if (!ai) return undefined;
  // The picker names models by tool; the identity picks the connection.
  const value = assistantValue(
    onIdentity(ai, { connections: OWN_CONNECTIONS }),
  );
  const found = picker.choices.find((c) => c.value === value);
  return found ? (found.shown ?? found.text) : undefined;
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
  input.title = 'Type / to insert a saved prompt';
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

/** What the composer is made with. */
export interface ComposerOptions extends ReplyChangesOptions {
  /** Stores attached files and finds what `@` attaches. */
  api: Pick<AriadneBridge, 'call'>;
  /**
   * Sends `text` for `ai` to answer, in place of question `replaces` when
   * editing; resolves true once the host has it.
   */
  send(
    text: string,
    ai: AssistantChoice | undefined,
    attachments: AttachmentInput[],
    replaces: number | undefined,
  ): Promise<boolean>;
  stop(): void;
  /** ↑ in an empty box: edits the last question, when there is one. */
  editLast?: () => boolean;
  /** Editing started or ended. */
  editChanged?: () => void;
  /** What the box is for, such as "Ask about your workspace". */
  label: string;
  /** Shows connection `id`'s row in Settings. */
  openConnection(id: ConnectionId): void;
  /** The chosen project, whose identity's connections answer. */
  project?: ProjectOf | undefined;
  prompts?: PromptLibrary;
}

/**
 * Where the user asks. Enter sends and Shift+Enter starts a new line. What
 * is typed is only cleared once the host has the question, and only if it
 * was not changed meanwhile; so are the attachments that went with it.
 * Send waits for files still on their way to the host.
 */
export function createComposer({
  api,
  send,
  stop,
  label,
  openConnection,
  project = () => undefined,
  prompts,
  editLast = () => false,
  editChanged = () => {},
  ...changeOptions
}: ComposerOptions): Composer {
  const { input, button, modelSelect } = composerControls(label);
  const form = el('form', { className: 'chat-ask' });
  const attach = createComposerAttach({
    api,
    input,
    area: form,
    prompts: prompts && { library: prompts, pick: (ai) => fill(ai) },
    onChange: () => draw(),
    projectId: () => project()?.id,
  });
  const picker = createModelFill(modelSelect, openConnection, project, () =>
    // Chips say when the picked model leaves pictures out.
    attach.attachments.setSeesPictures(
      seesPictures(assistantChoiceFrom(modelSelect.value)),
    ),
  );
  const { fill, note } = picker;
  const edit = createComposerEdit({
    ...changeOptions,
    input,
    attachments: attach.attachments,
    changed: editChanged,
  });
  const element = form;
  layOut(form, { edit, attach, input, modelSelect, button, note });
  let answering = false;
  let sending = false;
  let shown: Parameters<Composer['render']>[0] = {
    answering: false,
    connected: false,
  };
  // A press that began on Stop must not end on Send when the reply ends.
  const guard = holdWhilePressed(element, () => draw());

  function draw(): void {
    if (guard.held()) return;
    answering = shown.answering;
    edit.bar.render(edit.editing === undefined ? undefined : shown.replacing);
    const uploading = !answering && attach.attachments.busy();
    button.textContent = answering ? 'Stop' : uploading ? 'Uploading…' : 'Send';
    button.disabled = sending || uploading || !shown.connected;
    // The model of a reply on its way stays as it was.
    modelSelect.disabled = answering;
  }

  async function submit(): Promise<void> {
    if (answering) {
      stop();
      return;
    }
    const text = input.value.trim();
    const attachments = attach.attachments.inputs();
    if (!text || sending || !attachments) return;
    sending = true;
    button.disabled = true;
    const replaces = edit.editing;
    try {
      const ai = assistantChoiceFrom(modelSelect.value);
      if (await send(text, ai, attachments, replaces)) {
        attach.attachments.sent(attachments);
        const unchanged = input.value.trim() === text;
        if (unchanged) input.value = '';
        // The draft the edit set aside comes back.
        if (replaces !== undefined && edit.editing === replaces)
          edit.end(unchanged);
      }
    } finally {
      sending = false;
      draw();
    }
  }

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  input.addEventListener('keydown', (event) => {
    if (attach.key(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!answering) void submit();
    } else if (editKey(event, edit, editLast)) event.preventDefault();
  });

  return {
    element,
    input,
    render(state) {
      shown = state;
      note.hush(state.problemShown);
      draw();
    },
    edit: (question) => edit.start(question),
    get editing() {
      return edit.editing;
    },
    cancelEdit: () => edit.cancel(),
    questionGone: () => {
      if (!sending) edit.end(false);
    },
    choices: () => modelSelect.choices,
    closeMenu: () => attach.mention.close(),
    models: () => retryModels(modelSelect),
    modelName: (ai) => modelName(modelSelect, ai),
    useChoice: fill,
    setLocalModels: picker.setLocalModels,
    setToolModels: picker.setToolModels,
    rename: () => fill('keep'),
  };
}

/**
 * The model picker's choices, refilled when the models listed, the
 * connections' names or the identities change, and the note on the picked
 * connection's problem. `picked` runs after every refill and pick.
 */
function createModelFill(
  modelSelect: Picker,
  openConnection: (id: ConnectionId) => void,
  project: ProjectOf,
  picked: () => void,
) {
  // Claude's current family until Claude Code lists its own.
  let models: OfferedModels = {
    local: [],
    claude: CLAUDE_MODELS,
    codex: [],
    gemini: [],
    copilot: [],
  };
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
    const chosen =
      choice === 'keep' ? assistantChoiceFrom(modelSelect.value) : choice;
    fillAssistantChoices(modelSelect, chosen, models, project);
    note.show();
    picked();
  };
  // What the user picks meanwhile wins over a held choice.
  modelSelect.addEventListener('change', () => {
    if (held) held.choice = 'keep';
    picked();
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
  return {
    fill,
    note,
    setLocalModels(local: readonly string[]) {
      if (sameList(local, models.local, (a, b) => a === b)) return;
      models = { ...models, local };
      // What is picked now stays picked.
      fill('keep');
    },
    setToolModels(tool: ListingTool, listed: readonly RunModel[]) {
      if (sameModels(listed, models[tool])) return;
      models = { ...models, [tool]: listed };
      fill('keep');
    },
  };
}

/** The models the tools and servers list, which the picker offers. */
type OfferedModels = { local: readonly string[] } & Record<
  ListingTool,
  readonly RunModel[]
>;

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
 * user's own sign-in first, with Claude Code's own default and the models
 * it lists, then Codex on their ChatGPT sign-in, Gemini CLI on their
 * Google sign-in and Copilot CLI on their GitHub Copilot sign-in, each
 * with its own default and the models it lists,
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
    models.claude,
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
        ...listedChoices('gemini', asked, models.gemini, named('gemini')),
        ...listedChoices('copilot', asked, models.copilot, named('copilot')),
        // Offered only to a conversation that already uses it, until its
        // own tools are known to stay off on the real program (see the
        // host's acp-agents).
        ...(asked?.provider === 'antigravity'
          ? [defaultChoice('antigravity', named('antigravity'))]
          : []),
        ...local,
      ],
      project,
    ),
  );
  picker.value = assistantValue(asked);
}

/** A tool's own default, for a tool whose models the picker does not list. */
function defaultChoice(
  provider: 'antigravity',
  connection: ConnectionId,
): PickerChoice {
  return {
    value: assistantValue({ provider }),
    text: DEFAULT_MODEL,
    group: nameOf(connection),
    shown: modelVia(DEFAULT_MODEL, connection),
  };
}

/**
 * A tool's own default, then the models it lists, on its connection. Only
 * the model asked for now shows under its own name when the list lacks it.
 */
function listedChoices(
  tool: Exclude<ListingTool, 'claude'>,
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
