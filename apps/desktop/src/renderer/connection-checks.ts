import type { ConnectionId, ConnectionStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../ipc.ts';
import { statusWords, type StatusWords } from './connection-state.ts';

/**
 * What the last check of every connection found (`connections.status`), as
 * this window last heard it. One copy per window, like connection names:
 * Settings' Connections, the first-start guide and the assistant's model
 * picker all read it here, so they never disagree about a connection.
 */
let statuses: readonly ConnectionStatus[] | undefined;
const listeners = new Set<() => void>();
/** Bumped by every check, so an answer older than the newest is dropped. */
let asked = 0;

/** The connections the assistant answers through, in the picker's order. */
export const ASSISTANT_CONNECTIONS: readonly ConnectionId[] = [
  'claude',
  'codex',
  'gemini',
  'local',
];

/** The id of connection `id`'s row in Settings, where links to it land. */
export function connectionAnchor(id: ConnectionId): string {
  return `connection-${id}`;
}

/** Settings' section and row for connection `id`, for `openSettings`. */
export function connectionSettings(id: ConnectionId): string {
  return `assistant#${connectionAnchor(id)}`;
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
 * Checks every connection again and tells every listener. Resolves with
 * the answer, or undefined when a newer check was asked meanwhile (its
 * answer reaches the listeners); rejects when the host can't check.
 */
export async function checkConnections(
  api: Pick<AriadneBridge, 'call'>,
): Promise<readonly ConnectionStatus[] | undefined> {
  const mine = ++asked;
  const answer = await api.call('connections.status');
  if (mine !== asked) return undefined;
  statuses = answer;
  for (const listener of listeners) listener();
  return answer;
}

/** Forgets every answer and listener; for tests. */
export function resetConnectionChecks(): void {
  statuses = undefined;
  listeners.clear();
  asked += 1;
}
