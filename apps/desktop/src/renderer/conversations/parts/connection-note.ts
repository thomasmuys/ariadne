import type { ConnectionId, Project } from '@ariadne/contracts';
import {
  connectionWords,
  onConnectionChecks,
  statusOf,
} from '../../connection-checks.ts';
import { nameOf } from '../../connection-names.ts';
import { connectionIn } from '../../identities/identity-setup.ts';
import { button, el } from '../../dom.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import type { Picker } from '../../picker/picker.ts';
import { assistantChoiceFrom } from '../state/assistant-choice.ts';

/**
 * How the assistant's model picker shows connections that can't answer, by
 * the window's last check (the same one Settings' Connections shows): their
 * heading in the menu carries Settings' word for the state, and a line
 * under the picker names the picked one's problem with a way to Settings.
 */

/** Who the assistant works as: the identity of a project, or the default. */
export type ProjectOf = () => Pick<Project, 'id' | 'identityId'> | undefined;

/**
 * The connection a picker value answers through: the one the identity of
 * `project` picks for its tool.
 */
function connectionOf(value: string, project: ProjectOf): ConnectionId {
  const provider = assistantChoiceFrom(value)?.provider ?? 'claude';
  return provider === 'local' ? 'local' : connectionIn(project(), provider);
}

/**
 * What stops `id` from answering, in Settings' words; undefined when
 * nothing does, or no check has answered yet.
 */
function trouble(
  id: ConnectionId,
): { word: string; problem: string } | undefined {
  const { state, word } = connectionWords(id);
  if (state !== 'off' && state !== 'attention') return undefined;
  return { word, problem: statusOf(id)?.problem ?? `${nameOf(id)}: ${word}.` };
}

/**
 * The choices, with each one of a connection that can't answer under a
 * heading that says so (`Codex · Not installed`) and its problem as a
 * tooltip. They stay pickable: the user may be about to fix it.
 */
export function markConnections(
  choices: readonly PickerChoice[],
  project: ProjectOf,
): PickerChoice[] {
  return choices.map((choice) => {
    const id = connectionOf(choice.value, project);
    const found = trouble(id);
    if (!found) return choice;
    return {
      ...choice,
      group: `${nameOf(id)} · ${found.word}`,
      title: found.problem,
    };
  });
}

export interface ConnectionNote {
  readonly element: HTMLElement;
  /** Shows the picked connection's problem, if it has one. */
  show(): void;
  /**
   * Keeps quiet about connection `id`, whose problem the last answer
   * already shows with its fix; undefined speaks again.
   */
  hush(id: ConnectionId | undefined): void;
}

/**
 * The line under the model picker while the picked model's connection
 * can't answer: its problem, and a button to its row in Settings. It
 * follows what is picked and every check; `refill('keep')` redraws the
 * picker's choices after a check, keeping what is picked, so their headings
 * follow too.
 */
export function createConnectionNote(
  picker: Picker,
  openConnection: (id: ConnectionId) => void,
  refill: (choice: 'keep') => void,
  project: ProjectOf,
): ConnectionNote {
  const text = el('span');
  let shown: ConnectionId = 'claude';
  let hushed: ConnectionId | undefined;
  const open = button('Fix in Settings', () => openConnection(shown), {
    className: 'quiet small',
  });
  const element = el(
    'p',
    { className: 'chat-connection-note', hidden: true },
    text,
    open,
  );
  // Read out when it appears, as the picked model changes.
  element.setAttribute('role', 'status');

  function show(): void {
    const id = connectionOf(picker.value, project);
    const found = id === hushed ? undefined : trouble(id);
    // Kept while focused, so the keyboard isn't dropped on the way out.
    if (!found && element.contains(document.activeElement)) return;
    shown = id;
    element.hidden = !found;
    const words = found?.problem ?? '';
    if (text.textContent !== words) text.textContent = words;
  }
  picker.addEventListener('change', show);
  // A check that found it fixed while the button had focus shows now.
  element.addEventListener('focusout', () =>
    queueMicrotask(() => {
      if (!element.contains(document.activeElement)) show();
    }),
  );
  onConnectionChecks(() => {
    refill('keep');
    show();
  });
  return {
    element,
    show,
    hush(id) {
      if (id === hushed) return;
      hushed = id;
      show();
    },
  };
}
