import {
  connectionHarness,
  isAddedConnection,
  RUN_HARNESSES,
  RunHarness,
  type AddedConnectionId,
  type RunModel,
} from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import {
  agentChoices,
  onConnectionNames,
  runConnectionChoices,
} from '../../connection-names.ts';
import { el } from '../../dom.ts';
import { createPicker, type Picker } from '../../picker/picker.ts';

export interface AgentChoice {
  /** Which agent runs: Claude Code, Codex or an ACP agent. */
  readonly harnessSelect: Picker;
  readonly modelSelect: Picker;
  /** How the chosen agent signs in, and how it differs from the others. */
  readonly hint: HTMLElement;
  readonly harness: RunHarness;
  /**
   * The connection the user added that the run uses; undefined for the
   * agent's own (and always, without `connections`).
   */
  readonly connection: AddedConnectionId | undefined;
  /** The model picked; undefined for the agent's own default. */
  readonly model: string | undefined;
  /** Chooses an agent and model, as a schedule being edited has them. */
  set(harness: RunHarness, model: string | null): void;
  /** Called with the chosen agent's name whenever it changes. */
  onChange(listener: (name: string) => void): void;
  /** Loads the chosen agent's models. */
  load(): void;
  /** Drops answers on their way. */
  cancel(): void;
}

/**
 * The choice of agent (harness) and model for a new run. With
 * `connections`, the agent list also offers the connections the user added
 * (another sign-in of the same agent).
 */
export function createAgentChoice(
  context: RunsContext,
  { connections = false }: { connections?: boolean } = {},
): AgentChoice {
  const harnessSelect = createPicker({ className: 'field new-run-harness' });
  // Each agent by its connection's name; what is picked stays.
  const nameAgents = () =>
    harnessSelect.setChoices(
      connections ? runConnectionChoices() : agentChoices(),
    );
  nameAgents();
  // A removed connection leaves the list: what the picker falls back to
  // counts as a new pick, with its own models and hint.
  onConnectionNames(() => {
    const before = harnessSelect.value;
    nameAgents();
    if (harnessSelect.value !== before) agentPicked();
  });
  const modelSelect = createPicker({ className: 'field new-run-model' });
  const hint = el('p', { className: 'hint new-run-agent-hint' });
  /** Each agent's models, once it listed some. */
  const lists = new Map<RunHarness, RunModel[]>();
  /** Bumped by every load and change of agent. */
  let sequence = 0;
  /** A list that came while the user was in the model choice. */
  let later: RunModel[] | undefined;
  /** A model set in code, kept as a choice even if the agent lists no such model. */
  let wanted: string | undefined;
  const listeners: ((name: string) => void)[] = [];

  const harness = () => {
    const value = harnessSelect.value;
    return RunHarness.parse(
      isAddedConnection(value) ? connectionHarness(value) : value,
    );
  };

  function showModels(models: readonly RunModel[]): void {
    // Not under the user's hand while they pick one.
    if (document.activeElement === modelSelect) {
      later = [...models];
      return;
    }
    later = undefined;
    const picked = modelSelect.value || wanted;
    const listed = models.map((model) => ({
      value: model.id,
      text: model.label,
    }));
    // A saved model the agent no longer lists stays, rather than quietly
    // becoming the default when the schedule is saved again.
    if (wanted && !models.some((model) => model.id === wanted))
      listed.push({ value: wanted, text: wanted });
    modelSelect.setChoices([{ value: '', text: 'Default' }, ...listed]);
    if (listed.some((choice) => choice.value === picked))
      modelSelect.value = picked ?? '';
  }

  function showHint(): void {
    hint.replaceChildren(
      ...hintParts(harness(), isAddedConnection(harnessSelect.value)),
    );
  }

  function load(): void {
    const chosen = harness();
    const mine = ++sequence;
    showModels(lists.get(chosen) ?? []);
    if (lists.has(chosen)) return;
    context.api.call('runs.models', { harness: chosen }).then(
      ({ models }) => {
        if (mine !== sequence) return;
        if (models.length > 0) lists.set(chosen, models);
        showModels(models);
      },
      () => {
        // Without a list the run uses the agent's default model.
      },
    );
  }

  function changed(): void {
    showHint();
    load();
    const { name } = RUN_HARNESSES[harness()];
    for (const listener of listeners) listener(name);
  }

  function agentPicked(): void {
    wanted = undefined;
    modelSelect.value = '';
    changed();
  }

  harnessSelect.addEventListener('change', agentPicked);
  // The user's own pick, Default too, wins over the saved model.
  modelSelect.addEventListener('change', () => {
    wanted = undefined;
  });
  modelSelect.addEventListener('blur', () => {
    if (later) showModels(later);
  });
  showHint();
  showModels([]);

  return {
    harnessSelect,
    modelSelect,
    hint,
    get harness() {
      return harness();
    },
    get connection() {
      const value = harnessSelect.value;
      return isAddedConnection(value) ? value : undefined;
    },
    get model() {
      return modelSelect.value || undefined;
    },
    set(chosen, model) {
      harnessSelect.value = chosen;
      wanted = model ?? undefined;
      modelSelect.value = '';
      changed();
    },
    onChange(listener) {
      listeners.push(listener);
    },
    load,
    cancel() {
      sequence += 1;
    },
  };
}

/** How the chosen agent signs in, and how it differs from the others. */
function hintParts(harness: RunHarness, added: boolean): (string | Node)[] {
  const info = RUN_HARNESSES[harness];
  return [
    `Runs use the ${info.name} installed on this computer and your ${info.account}, never an API key. `,
    ...(added
      ? [
          'This connection signs in from a folder of its own; Settings › AI › Connections shows how.',
        ]
      : [
          'Sign in once with ',
          el('code', { textContent: info.signIn }),
          ' in a terminal.',
        ]),
    info.repliesMidTurn
      ? ''
      : ` ${info.speaker} reads a reply sent while it works once its current turn ends.`,
  ];
}
