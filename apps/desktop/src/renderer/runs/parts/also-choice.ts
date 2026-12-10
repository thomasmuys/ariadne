import { RunHarness } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { agentChoices, onConnectionNames } from '../../connection-names.ts';
import { el } from '../../dom.ts';
import { createPicker } from '../../picker/picker.ts';
import { createAgentChoice } from './agent-choice.ts';
import { field } from './project-choice.ts';

export interface AlsoChoice {
  /** Also run with, and the second agent's model once one is picked. */
  readonly element: HTMLElement;
  /** The second agent and model; undefined to run on one agent only. */
  readonly agent: { harness: RunHarness; model?: string } | undefined;
  /** Runs when the user picks a second agent or none. */
  onChange(listener: () => void): void;
  /** Loads the second agent's models. */
  load(): void;
  /** Drops answers on their way. */
  cancel(): void;
}

/** The value of Also run with that runs on one agent only. */
const NONE = '';

/**
 * Also run with: a second agent (and its model) that gets the same prompt
 * in the queue, on a branch of its own, so the two can be compared.
 */
export function createAlsoChoice(context: RunsContext): AlsoChoice {
  const select = createPicker({ className: 'field new-run-also' });
  const nameAgents = () =>
    select.setChoices([
      { value: NONE, text: 'No second agent' },
      ...agentChoices(),
    ]);
  nameAgents();
  onConnectionNames(nameAgents);
  select.value = NONE;
  // Its own agent picker stays out of the form: Also run with stands in.
  const second = createAgentChoice(context);
  const modelField = field('Its model', second.modelSelect);
  const element = el(
    'div',
    { className: 'new-run-agent' },
    field('Also run with', select),
    modelField,
  );
  const listeners: (() => void)[] = [];

  const picked = () =>
    select.value === NONE ? undefined : RunHarness.parse(select.value);

  function show(): void {
    const harness = picked();
    modelField.hidden = harness === undefined;
    if (harness !== undefined) second.set(harness, null);
  }
  select.addEventListener('change', () => {
    show();
    for (const listener of listeners) listener();
  });
  show();

  return {
    element,
    get agent() {
      const harness = picked();
      if (harness === undefined) return undefined;
      const { model } = second;
      return model === undefined ? { harness } : { harness, model };
    },
    onChange(listener) {
      listeners.push(listener);
    },
    load() {
      if (picked() !== undefined) second.load();
    },
    cancel: second.cancel,
  };
}
