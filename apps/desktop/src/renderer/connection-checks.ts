import type { ConnectionId, ConnectionStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { statusWords, type StatusWords } from './connection-state.ts';
import { latestAnswer } from './latest-answer.ts';

/**
 * What the last check of every connection found (`connections.status`), as
 * this window last heard it. One copy per window, like connection names:
 * Settings' Connections, the first-start guide and the assistant's model
 * picker all read it here, so they never disagree about a connection.
 */
let statuses: readonly ConnectionStatus[] | undefined;
/** When `statuses` came, by `Date.now()`. */
let checkedAt = 0;
/** When the check that `statuses` answers started, by `Date.now()`. */
let startedAt = 0;
const listeners = new Set<() => void>();
/** The check on its way, which every caller meanwhile shares. */
let running: Promise<readonly ConnectionStatus[]> | undefined;
/** A reset drops it, so a check from before it changes nothing. */
const resets = latestAnswer();

/** How long an answer counts as fresh when the assistant opens. */
const RECENT_CHECK_MS = 15_000;

/**
 * The connections the assistant answers through, in the order its model
 * picker lists them (Antigravity CLI only for conversations that use it).
 */
export const ASSISTANT_CONNECTIONS: readonly ConnectionId[] = [
  'claude',
  'codex',
  'gemini',
  'copilot',
  'local',
];

/** The id of connection `id`'s row in Settings, where links to it land. */
export function connectionAnchor(id: ConnectionId): string {
  return `connection-${id}`;
}

/** The id of the Sign in button in connection `id`'s row in Settings. */
export function signInAnchor(id: ConnectionId): string {
  return `${connectionAnchor(id)}-sign-in`;
}

/**
 * Settings' section and row for connection `id`, for `openSettings`: its
 * Sign in button when the last check offered one, so a link that says
 * Sign in lands on it, else the row. Anchors after the first are where to
 * land when it isn't there.
 */
export function connectionSettings(id: ConnectionId): string {
  const signIn = statusOf(id)?.fixes.some((fix) => fix.kind === 'signIn');
  // Settings may have drawn another check: the row, when the button is gone.
  return signIn
    ? `assistant#${signInAnchor(id)} ${connectionAnchor(id)}`
    : `assistant#${connectionAnchor(id)}`;
}

/** What the last check found; undefined until one answered. */
export function connectionStatuses(): readonly ConnectionStatus[] | undefined {
  return statuses;
}

/** What the last check found for `id`; undefined until one answered. */
export function statusOf(id: ConnectionId): ConnectionStatus | undefined {
  return statuses?.find((status) => status.id === id);
}

/** How Settings words `id`'s state now: `checking` until a check answered. */
export function connectionWords(id: ConnectionId): StatusWords {
  return statusWords(statusOf(id));
}

/** Calls `listener` after each check that answered; returns how to stop. */
export function onConnectionChecks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Checks every connection again and tells every listener. A check already
 * on its way is shared rather than started again: each starts every tool
 * briefly, and one at a time means answers can't land out of order.
 * Rejects when the host can't check.
 */
export function checkConnections(
  api: Pick<AriadneBridge, 'call'>,
): Promise<readonly ConnectionStatus[]> {
  const reset = resets.last();
  const started = Date.now();
  running ??= api
    .call('connections.status')
    .then((answer) => {
      if (reset.stale()) return answer;
      statuses = answer;
      checkedAt = Date.now();
      startedAt = started;
      for (const listener of listeners) listener();
      return answer;
    })
    .finally(() => {
      if (!reset.stale()) running = undefined;
    });
  return running;
}

/**
 * Checks every connection unless the last answer is younger than
 * `RECENT_CHECK_MS`, as when the assistant opens again soon after.
 */
export function checkConnectionsUnlessRecent(
  api: Pick<AriadneBridge, 'call'>,
): Promise<readonly ConnectionStatus[]> {
  if (statuses && Date.now() - checkedAt < RECENT_CHECK_MS)
    return Promise.resolve(statuses);
  return checkConnections(api);
}

/**
 * When the check the window last heard started, by `Date.now()`: what it
 * says holds for anything that happened before then.
 */
export function lastCheckStarted(): number {
  return startedAt;
}

/** Forgets every answer and listener; for tests. */
export function resetConnectionChecks(): void {
  statuses = undefined;
  checkedAt = 0;
  startedAt = 0;
  running = undefined;
  listeners.clear();
  resets.drop();
}
