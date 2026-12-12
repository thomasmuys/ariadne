import {
  answerGroups,
  blocksRetry,
  shownAnswer,
  signInProblemOf,
  type AssistantChoice,
  type ConnectionId,
  type ConversationMessage,
  type SignInProblemKind,
} from '@ariadne/contracts';
import { connectionWords } from '../../connection-checks.ts';
import { nameOf } from '../../connection-names.ts';
import { button, el } from '../../dom.ts';
import { connectionIn } from '../../identities/identity-setup.ts';
import type { ProjectOf } from './connection-note.ts';

/**
 * An answer that failed because of how its tool signed in (not signed in,
 * an account that can't use it, an API key, a plan that doesn't cover it):
 * one line in plain words with the one action that fixes it, in place of
 * the host's longer words. Retry waits until the connection works again,
 * by the window's last check, which a sign-in from Settings runs.
 */

/** Where Claude's plan is managed, for a plan that doesn't cover a question. */
export const CLAUDE_PLAN_URL = 'https://claude.ai/settings/billing';

export interface SignInProblemOptions {
  /** Shows connection `id`'s row in Settings, on its Sign in button if it has one. */
  openConnection(id: ConnectionId): void;
  /** Opens a link; here only a web page, in a browser tab. */
  open(target: { kind: 'web'; url: string }): void;
  /** The project the conversation's replies sign in as. */
  project?: ProjectOf | undefined;
}

/** The connection an answer came through: the one it names, else the project's. */
function answerConnection(
  ai: AssistantChoice | null,
  project: ProjectOf | undefined,
): ConnectionId {
  if (ai && 'connection' in ai && ai.connection) return ai.connection;
  const provider = ai?.provider ?? 'claude';
  return provider === 'local' ? 'local' : connectionIn(project?.(), provider);
}

/** An answer's sign-in problem, and whether it still stands. */
interface Problem {
  kind: SignInProblemKind;
  connection: ConnectionId;
  /** The connection works again, by the last check. */
  fixed: boolean;
}

function problemOf(
  answer: ConversationMessage,
  project: ProjectOf | undefined,
): Problem | undefined {
  const kind = signInProblemOf(answer.error);
  if (!kind) return undefined;
  const connection = answerConnection(answer.ai, project);
  return {
    kind,
    connection,
    fixed: connectionWords(connection).state === 'ready',
  };
}

/** Whether Retry on `answer` can't work until its connection is fixed. */
export function retryWaits(
  answer: ConversationMessage,
  project: ProjectOf | undefined,
): boolean {
  const problem = problemOf(answer, project);
  return !!problem && blocksRetry(problem.kind) && !problem.fixed;
}

/**
 * The connection whose problem the last answer shown already names, so the
 * note under the model picker doesn't say it a second time.
 */
export function shownProblem(
  messages: readonly ConversationMessage[],
  project: ProjectOf | undefined,
): ConnectionId | undefined {
  const last = answerGroups(messages).at(-1);
  const answer = last && shownAnswer(last.answers);
  const problem = answer && problemOf(answer, project);
  return problem && !problem.fixed ? problem.connection : undefined;
}

/** What the line says and the button it offers, for each kind. */
function wordsFor(
  { kind, connection, fixed }: Problem,
  options: SignInProblemOptions,
): { text: string; action?: HTMLButtonElement } {
  const name = nameOf(connection);
  if (fixed && blocksRetry(kind))
    return { text: `${name} is ready now. Retry to ask again.` };
  const settings = (label: string) => {
    const action = button(label, () => options.openConnection(connection), {
      className: 'small',
    });
    // Retry takes its place once fixed, and keeps the keyboard there.
    action.dataset['focusKey'] = 'retry';
    return action;
  };
  if (kind === 'signIn')
    return { text: `${name} is not signed in.`, action: settings('Sign in') };
  if (kind === 'account')
    return {
      text: `This account can't use ${name}. Sign in with another one.`,
      action: settings('Change account'),
    };
  if (kind === 'apiKey')
    return {
      text: `${name} is set up with an API key, which Ariadne doesn't use. Remove the key and sign in with your subscription.`,
      action: settings('Fix in Settings'),
    };
  const plan = button(
    'Check your plan',
    () => options.open({ kind: 'web', url: CLAUDE_PLAN_URL }),
    { className: 'small' },
  );
  plan.dataset['focusKey'] = 'check-plan';
  return { text: 'Your Claude plan does not cover this.', action: plan };
}

/** The error under an answer: a sign-in problem's line, or the host's words. */
export function answerError(
  answer: ConversationMessage,
  options: SignInProblemOptions,
): HTMLElement[] {
  if (!answer.error) return [];
  const problem = problemOf(answer, options.project);
  if (!problem)
    return [el('p', { className: 'chat-error', textContent: answer.error })];
  const { text, action } = wordsFor(problem, options);
  const line = el(
    'div',
    { className: 'chat-error chat-sign-in-problem' },
    el('span', { textContent: text }),
    ...(action ? [action] : []),
  );
  line.dataset['state'] = problem.fixed ? 'fixed' : 'problem';
  return [line];
}
