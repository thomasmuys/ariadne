import type { AgentRun } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { cloudAgent } from '../state/cloud-text.ts';
import type { RunsContext } from './context.ts';

export interface ContinueHere {
  /** Shows or hides the command, beside Open in Claude or Open Codex. */
  readonly toggle: HTMLButtonElement;
  /** The command to go on with the session in a terminal, with Copy. */
  readonly panel: HTMLElement;
  render(run: AgentRun): void;
}

/** The command that moves a cloud session to a terminal in the run's folder. */
export function teleportCommand(
  run: Pick<AgentRun, 'sessionId' | 'harness'>,
): string {
  return cloudAgent(run).continueCommand(run.sessionId ?? '');
}

/** Ids for each panel, which its toggle names. */
let made = 0;

/**
 * Continue here: the command (`claude --teleport`, `codex resume --cloud`)
 * that brings a cloud run's session to a terminal on this computer, to
 * copy. It is interactive (it can switch the folder's branch), so Ariadne
 * shows the command rather than running it.
 */
export function createContinueHere(context: RunsContext): ContinueHere {
  const id = `run-teleport-${++made}`;
  const folder = el('span');
  const command = el('code', { className: 'run-teleport-command' });
  const said = el('span', { className: 'run-teleport-said hint' });
  said.setAttribute('role', 'status');
  const copy = button(
    'Copy',
    () => {
      context.api.copyText(command.textContent).then(
        () => (said.textContent = 'Copied. Run it in a terminal there.'),
        () => (said.textContent = 'Select the command to copy it.'),
      );
    },
    { className: 'quiet small' },
  );
  copy.setAttribute('aria-label', 'Copy the command');
  const panel = el(
    'p',
    { className: 'run-teleport', id },
    folder,
    command,
    copy,
    said,
  );
  panel.hidden = true;
  const toggle = button(
    'Continue here',
    () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      said.textContent = '';
    },
    { className: 'small run-continue-here' },
  );
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);
  /** The run the panel was drawn for: another run closes it. */
  let shown = '';

  return {
    toggle,
    panel,
    render(run) {
      const offered = run.where === 'cloud' && run.sessionId !== null;
      toggle.hidden = !offered;
      if (run.id !== shown || !offered) {
        shown = run.id;
        panel.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        said.textContent = '';
      }
      folder.textContent = `In a terminal in ${run.folder}, run `;
      command.textContent = teleportCommand(run);
    },
  };
}
