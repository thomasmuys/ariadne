import {
  connectionName,
  modelWithConnection,
  RunHarness,
  type ConnectionId,
  type ConnectionNames,
} from '@ariadne/contracts';
import { followHost, type FollowHostApi } from './follow-host.ts';
import type { PickerChoice } from './picker/choices.ts';
import type { AriadneBridge } from '../ipc.ts';

/**
 * The names the user gave connections (Settings › AI), as this window last
 * heard them. One copy per window, like the theme: every picker and list
 * that names a route reads it here and redraws when it changes.
 */
let names: ConnectionNames = {};
const listeners = new Set<() => void>();
/**
 * Bumped by every load and change, so a load's answer older than either is
 * dropped. Changes themselves (events, rename answers) reach the window in
 * the order the host made them, so the last one in wins.
 */
let asked = 0;

/** What `id` is called here: the user's name for it, or its default. */
export function nameOf(id: ConnectionId): string {
  return connectionName(names, id);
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

/** Calls `listener` after each change of names; returns how to stop. */
export function onConnectionNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Takes names the host sent, telling every listener. */
export function useConnectionNames(next: ConnectionNames): void {
  asked += 1;
  show(next);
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
  asked += 1;
  const answer = await api.call('connections.rename', { id, name });
  asked += 1;
  show(answer);
}

function show(next: ConnectionNames): void {
  if (sameNames(names, next)) return;
  names = next;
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
    if (event.event === 'connections.changed')
      useConnectionNames(event.data.names);
  });
  followHost(api, {
    load: () => {
      const mine = ++asked;
      api.call('connections.names').then((answer) => {
        if (mine === asked) show(answer);
      }, onError);
    },
    onError,
  });
}

function sameNames(a: ConnectionNames, b: ConnectionNames): boolean {
  const keys = Object.keys(a) as ConnectionId[];
  return (
    keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
  );
}
