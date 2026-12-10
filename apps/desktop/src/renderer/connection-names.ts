import {
  connectionName,
  modelWithConnection,
  RunHarness,
  type AddedConnection,
  type ConnectionId,
  type ConnectionNames,
  type ConnectionSetup,
  type FolderHarness,
} from '@ariadne/contracts';
import { followHost, type FollowHostApi } from './follow-host.ts';
import type { PickerChoice } from './picker/choices.ts';
import type { AriadneBridge } from '../ipc.ts';

/**
 * The names the user gave connections and the connections they added
 * (Settings › AI), as this window last heard them. One copy per window,
 * like the theme: every picker and list that names a route reads it here
 * and redraws when it changes.
 */
let setup: ConnectionSetup = { names: {}, added: [] };
const listeners = new Set<() => void>();
/**
 * Bumped by every load and change, so a load's answer older than either is
 * dropped. Changes themselves (events, rename answers) reach the window in
 * the order the host made them, so the last one in wins.
 */
let asked = 0;

/** What `id` is called here: the user's name for it, or its default. */
export function nameOf(id: ConnectionId): string {
  return connectionName(setup, id);
}

/** The connections the user added, oldest first. */
export function addedConnections(): readonly AddedConnection[] {
  return setup.added;
}

/** A chosen model with its route, such as `Claude Opus 5.5 · Claude Code`. */
export function modelVia(model: string, id: ConnectionId): string {
  return modelWithConnection(model, nameOf(id));
}

/** The agents that run work, each by its connection's name, for a picker. */
export function agentChoices(): PickerChoice[] {
  return RunHarness.options.map((harness) => ({
    value: harness,
    text: nameOf(harness),
  }));
}

/**
 * Every connection an agent run can use, each by its name: each harness's
 * own, followed by the ones the user added for it. Valued by connection id.
 */
export function runConnectionChoices(): PickerChoice[] {
  return RunHarness.options.flatMap((harness) => [
    { value: harness, text: nameOf(harness) },
    ...setup.added
      .filter((connection) => connection.harness === harness)
      .map((connection) => ({ value: connection.id, text: connection.name })),
  ]);
}

/** Calls `listener` after each change of names; returns how to stop. */
export function onConnectionNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Takes connections the host sent, telling every listener. */
export function useConnectionSetup(next: ConnectionSetup): void {
  asked += 1;
  show(next);
}

/** Forgets every name, added connection and listener; for tests. */
export function resetConnectionNames(): void {
  listeners.clear();
  useConnectionSetup({ names: {}, added: [] });
}

/** Takes names alone, with no added connections (tests). */
export function useConnectionNames(
  names: ConnectionNames,
  added: AddedConnection[] = [],
): void {
  useConnectionSetup({ names, added });
}

/**
 * Names connection `id` (empty for its default) and shows the new names
 * here at once; other windows hear of it from the host.
 */
export async function renameConnection(
  api: Pick<AriadneBridge, 'call'>,
  id: ConnectionId,
  name: string,
): Promise<void> {
  await change(() => api.call('connections.rename', { id, name }));
}

/**
 * Adds a connection for `harness`, in a sign-in folder Ariadne makes or the
 * one given, and shows it here at once. Answers its id.
 */
export async function addConnection(
  api: Pick<AriadneBridge, 'call'>,
  params: { harness: FolderHarness; name: string; folder?: string },
): Promise<ConnectionId | undefined> {
  const before = new Set(setup.added.map((connection) => connection.id));
  await change(() => api.call('connections.add', params));
  return setup.added.find((connection) => !before.has(connection.id))?.id;
}

/** Removes an added connection and shows that here at once. */
export async function removeConnection(
  api: Pick<AriadneBridge, 'call'>,
  id: AddedConnection['id'],
): Promise<void> {
  await change(() => api.call('connections.remove', { id }));
}

/** Sends a change, then shows the host's answer, which holds every change. */
async function change(send: () => Promise<ConnectionSetup>): Promise<void> {
  asked += 1;
  const answer = await send();
  asked += 1;
  show(answer);
}

function show(next: ConnectionSetup): void {
  if (sameSetup(setup, next)) return;
  setup = next;
  for (const listener of listeners) listener();
}

/**
 * Loads the names on every connect and again whenever another window or
 * client renames one. Called once per window.
 */
export function followConnectionNames(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): void {
  api.onHostEvent((event) => {
    if (event.event === 'connections.changed') useConnectionSetup(event.data);
  });
  followHost(api, {
    load: () => {
      const mine = ++asked;
      api.call('connections.list').then((answer) => {
        if (mine === asked) show(answer);
      }, onError);
    },
    onError,
  });
}

function sameSetup(a: ConnectionSetup, b: ConnectionSetup): boolean {
  const keys = Object.keys(a.names) as (keyof ConnectionNames)[];
  return (
    keys.length === Object.keys(b.names).length &&
    keys.every((k) => a.names[k] === b.names[k]) &&
    JSON.stringify(a.added) === JSON.stringify(b.added)
  );
}
