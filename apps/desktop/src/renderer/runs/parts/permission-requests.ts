import type { AgentRun, RunPermissionRequest } from '@ariadne/contracts';
import { speakerOf } from '../state/run-text.ts';
import { prettyInput, toolSummary } from '../tool-text.ts';
import type { RunsContext } from './context.ts';
import { el } from '../../dom.ts';

export interface PermissionRequests {
  readonly element: HTMLElement;
  /** Draws the run's open requests; true when they changed. */
  render(run: AgentRun): boolean;
  clear(): void;
}

interface PermissionRequestsOptions {
  context: RunsContext;
  /** Where the keyboard goes when the last request it was on is answered. */
  fallbackFocus(): HTMLElement;
}

/** The permission requests the agent waits on, each with Allow and Deny. */
export function createPermissionRequests({
  context,
  fallbackFocus,
}: PermissionRequestsOptions): PermissionRequests {
  const element = el('div', { className: 'run-pending' });
  /** The requests on screen, so a redraw skips unchanged ones. */
  let shownKey = '';

  function request(run: AgentRun, pending: RunPermissionRequest): HTMLElement {
    const allow = el('button', {
      type: 'button',
      className: 'run-allow primary',
      textContent: 'Allow',
    });
    const deny = el('button', { type: 'button', textContent: 'Deny' });
    const answer = (yes: boolean) => {
      allow.disabled = true;
      deny.disabled = true;
      context.api
        .call('runs.answer', {
          id: run.id,
          requestId: pending.requestId,
          allow: yes,
        })
        .then(({ answered }) => {
          if (!answered) context.onNotice('That request was already answered.');
        })
        .catch((error: unknown) => {
          allow.disabled = false;
          deny.disabled = false;
          context.onError(error);
        });
    };
    allow.addEventListener('click', () => answer(true));
    deny.addEventListener('click', () => answer(false));
    const summary = toolSummary(pending.tool, pending.input);
    return el(
      'section',
      { className: 'run-request' },
      el('h3', {
        tabIndex: -1,
        textContent: `${speakerOf(run)} wants to use ${pending.tool}${summary ? `: ${summary}` : ''}`,
      }),
      el('pre', { textContent: prettyInput(pending.input) }),
      el('div', { className: 'run-request-actions' }, allow, deny),
    );
  }

  return {
    element,
    render(run) {
      const key = run.pending.map((p) => p.requestId).join(',');
      if (key === shownKey) return false;
      // Keep the keyboard on the requests if it was there.
      const hadFocus = element.contains(document.activeElement);
      shownKey = key;
      element.replaceChildren(...run.pending.map((p) => request(run, p)));
      // Never take the keyboard from elsewhere, such as a reply being typed.
      // When it was on an answered request, move it to the next request's
      // heading, never to Allow: a second Enter must not approve a command
      // nobody has read.
      if (hadFocus)
        (
          element.querySelector<HTMLElement>('.run-request h3') ??
          fallbackFocus()
        ).focus();
      return true;
    },
    clear() {
      shownKey = '';
      element.replaceChildren();
    },
  };
}
