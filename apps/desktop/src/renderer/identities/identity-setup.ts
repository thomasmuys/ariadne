import {
  identityConnection,
  projectIdentity,
  type ConnectionId,
  type Identity,
  type IdentitySetup,
  type Project,
  type RunHarness,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { latestAnswer } from '../latest-answer.ts';

/**
 * The identities (Settings › Identities) as this window last heard them.
 * One copy per window, like connection names: the project field, the run
 * form, the assistant's model picker and the run header all read it here.
 */
let setup: IdentitySetup | undefined;
const listeners = new Set<() => void>();
/**
 * Every change drops the loads on their way, so a load's answer older than
 * a later load or change is dropped. Changes reach the window in the order the host made them, so the
 * last one in wins.
 */
const lists = latestAnswer();

/** Every identity and the default's id; undefined until the first load. */
export function identitySetup(): IdentitySetup | undefined {
  return setup;
}

/** Whether the user has more than one identity, so there is a choice to show. */
export function hasIdentities(): boolean {
  return (setup?.identities.length ?? 0) > 1;
}

/**
 * Who Ariadne works as in `project` (null: outside every project): its
 * identity, or the default one. Undefined until the first load.
 */
export function identityOf(
  project: Pick<Project, 'identityId'> | null | undefined,
): Identity | undefined {
  return setup && projectIdentity(setup, project?.identityId ?? null);
}

/**
 * The connection `harness` signs in with in `project`; the tool's own
 * until the identities are known.
 */
export function connectionIn(
  project: Pick<Project, 'identityId'> | null | undefined,
  harness: RunHarness,
): ConnectionId {
  const identity = identityOf(project);
  return identity ? identityConnection(identity, harness) : harness;
}

/** Calls `listener` after each change; returns how to stop. */
export function onIdentities(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Takes identities the host sent, telling every listener. */
export function useIdentitySetup(next: IdentitySetup | undefined): void {
  lists.drop();
  show(next);
}

/** Forgets the identities and every listener; for tests. */
export function resetIdentities(): void {
  listeners.clear();
  useIdentitySetup(undefined);
}

/** Sends a change and shows the host's answer here at once. */
export async function changeIdentities(
  send: () => Promise<IdentitySetup>,
): Promise<IdentitySetup> {
  lists.drop();
  const answer = await send();
  lists.drop();
  show(answer);
  return answer;
}

function show(next: IdentitySetup | undefined): void {
  if (JSON.stringify(setup) === JSON.stringify(next)) return;
  setup = next;
  for (const listener of listeners) listener();
}

/**
 * Loads the identities on every connect and again whenever another window
 * or client changes one. Called once per window.
 */
export function followIdentities(
  api: FollowHostApi & Pick<AriadneBridge, 'call'>,
  onError: (error: unknown) => void,
): void {
  api.onHostEvent((event) => {
    if (event.event === 'identities.changed') useIdentitySetup(event.data);
  });
  followHost(api, {
    load: () => {
      const asked = lists.ask();
      api.call('identities.list').then((answer) => {
        if (!asked.stale()) show(answer);
      }, onError);
    },
    onError,
  });
}
