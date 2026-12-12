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
import type { AriadneBridge } from '../../../ipc.ts';
import {
  checkConnections,
  checkConnectionsUnlessRecent,
  connectionWords,
  lastCheckStarted,
} from '../../connection-checks.ts';
import { nameOf } from '../../connection-names.ts';
import { button, el } from '../../dom.ts';
import { connectionIn } from '../../identities/identity-setup.ts';
import type { ProjectOf } from './connection-note.ts';

/**
 * An answer that failed because of how its tool signed in (not signed in,
 * an account that can't use it, an API key, a plan that doesn't cover it):
 * one line in plain words with the one action that fixes it, in place of
 * the host's longer words. Retry waits until a check that started after
 * the answer says the connection works again; a sign-in from Settings runs
 * one, and so does the pane when such an answer shows.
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

/**
 * Where an answer's problem stands, by the checks since it came:
 * - `unchecked`: no check has started since, so none can say;
 * - `problem`: a check since says the connection still can't answer;
 * - `fixed`: a check said so, and a later one that it works now;
 * - `unsure`: the first check since already said it works, though the tool
 *   refused the answer (a sign-in that ended, the window's check out of date).
 * Problems no check can tell (an account, a plan) stay `problem`.
 */
type Standing = 'unchecked' | 'problem' | 'fixed' | 'unsure';

/** An answer's sign-in problem, and where it stands. */
interface Problem {
  kind: SignInProblemKind;
  connection: ConnectionId;
  standing: Standing;
}

/**
 * Answers whose connection a check since said can't answer, newest last,
 * so a later check that says it works means it was fixed. A few at most.
 */
const SEEN_PROBLEM: number[] = [];
const SEEN_LIMIT = 20;

function standingOf(answer: ConversationMessage, ready: boolean): Standing {
  if (lastCheckStarted() <= Date.parse(answer.at)) return 'unchecked';
  if (!ready) {
    if (!SEEN_PROBLEM.includes(answer.id)) {
      SEEN_PROBLEM.push(answer.id);
      if (SEEN_PROBLEM.length > SEEN_LIMIT) SEEN_PROBLEM.shift();
    }
    return 'problem';
  }
  return SEEN_PROBLEM.includes(answer.id) ? 'fixed' : 'unsure';
}

function problemOf(
  answer: ConversationMessage,
  project: ProjectOf | undefined,
): Problem | undefined {
  const kind = signInProblemOf(answer.error);
  if (!kind) return undefined;
  const connection = answerConnection(answer.ai, project);
  const standing = blocksRetry(kind)
    ? standingOf(answer, connectionWords(connection).state === 'ready')
    : 'problem';
  return { kind, connection, standing };
}

/** Whether a problem still stops the connection, as far as is known. */
const stands = (problem: Problem) =>
  problem.standing === 'unchecked' || problem.standing === 'problem';

/** Whether Retry on `answer` can't work until its connection is fixed. */
export function retryWaits(
  answer: ConversationMessage,
  project: ProjectOf | undefined,
): boolean {
  const problem = problemOf(answer, project);
  return !!problem && blocksRetry(problem.kind) && stands(problem);
}

/** The last answer shown, if the open conversation has one. */
function lastShown(
  messages: readonly ConversationMessage[],
): ConversationMessage | undefined {
  const last = answerGroups(messages).at(-1);
  return last && shownAnswer(last.answers);
}

/**
 * The connection whose problem the last answer shown already names, so the
 * note under the model picker doesn't say it a second time.
 */
export function shownProblem(
  messages: readonly ConversationMessage[],
  project: ProjectOf | undefined,
): ConnectionId | undefined {
  const answer = lastShown(messages);
  const problem = answer && problemOf(answer, project);
  return problem && stands(problem) ? problem.connection : undefined;
}

/**
 * Whether the last answer shown holds Retry back until a check runs: the
 * pane checks the connections then, and again when the window comes back.
 */
function waitsOnCheck(
  messages: readonly ConversationMessage[],
  project: ProjectOf | undefined,
): 'unchecked' | 'problem' | undefined {
  const answer = lastShown(messages);
  const problem = answer && problemOf(answer, project);
  if (!problem || !blocksRetry(problem.kind) || !stands(problem)) return;
  return problem.standing === 'unchecked' ? 'unchecked' : 'problem';
}

/** What the line says and the button it offers, for each kind. */
function wordsFor(
  { kind, connection, standing }: Problem,
  options: SignInProblemOptions,
): { text: string; action?: HTMLButtonElement } {
  const name = nameOf(connection);
  const settings = (label: string, focusKey = 'retry') => {
    const action = button(label, () => options.openConnection(connection), {
      className: 'small',
    });
    // Retry takes its place once fixed, and keeps the keyboard there.
    action.dataset['focusKey'] = focusKey;
    return action;
  };
  if (standing === 'fixed')
    return { text: `${name} is ready now. Retry to ask again.` };
  if (standing === 'unsure')
    return {
      text: `${name} says it is signed in now. Retry to ask again, or sign in once more if it fails.`,
      action: settings('Sign in', 'sign-in'),
    };
  if (kind === 'signIn')
    return { text: `${name} is not signed in.`, action: settings('Sign in') };
  if (kind === 'account')
    return {
      text: `This account can't use ${name}. Sign in with another one, then retry.`,
      action: settings('Change account', 'change-account'),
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
  const prefix =
    answer.text.trim() && answer.error !== 'Stopped.'
      ? 'Stopped before the end. '
      : '';
  if (!problem)
    return [
      el('p', { className: 'chat-error', textContent: prefix + answer.error }),
    ];
  const { text, action } = wordsFor(problem, options);
  const line = el(
    'div',
    { className: 'chat-error chat-sign-in-problem' },
    el('span', { textContent: prefix + text }),
    ...(action ? [action] : []),
  );
  line.dataset['state'] = stands(problem) ? 'problem' : 'fixed';
  return [line];
}

export interface ProblemChecks {
  /** The transcript drew `messages`. */
  drawn(messages: readonly ConversationMessage[]): void;
}

/**
 * Checks the connections when the last answer shown waits on a check: at
 * once for one no check has seen yet, and when the window comes back for
 * one whose problem still stands (the user may have signed in in a
 * terminal). Each such answer asks once, so a failing check doesn't repeat
 * with every redraw. It lives as long as its pane, which is the window's.
 */
export function followProblemChecks(
  api: Pick<AriadneBridge, 'call'>,
  project: ProjectOf | undefined,
): ProblemChecks {
  let shown: readonly ConversationMessage[] = [];
  let asked: number | undefined;
  const ignore = () => {};
  window.addEventListener('focus', () => {
    if (waitsOnCheck(shown, project))
      checkConnectionsUnlessRecent(api).catch(ignore);
  });
  return {
    drawn(messages) {
      shown = messages;
      if (waitsOnCheck(messages, project) !== 'unchecked') return;
      const id = lastShown(messages)?.id;
      if (id === asked) return;
      asked = id;
      checkConnections(api).catch(ignore);
    },
  };
}
