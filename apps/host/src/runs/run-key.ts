import { RUN_HARNESSES, type RunHarness } from '@ariadne/contracts';
import type { AgentEndpoint, AgentKeys } from '../agent-keys.ts';
import type { IdentityStore } from '../identities/store.ts';

/**
 * A key of the run's own to Ariadne's MCP server, so what its agent changes
 * names the run and the tabs it opens use its identity's browser profile.
 * The identity is read at each start of the agent: a change applies from
 * the next reply.
 */
export function runKey(
  { keys, identities }: { keys: AgentKeys; identities: IdentityStore },
  run: { id: string; harness: RunHarness; identityId: string | null },
): AgentEndpoint | undefined {
  const { identityId } = run;
  const profile =
    identityId !== null && identities.has(identityId)
      ? identities.resolve(identityId).browserProfile
      : null;
  return keys.issue({
    actor: {
      kind: 'agent',
      name: RUN_HARNESSES[run.harness].name,
      runId: run.id,
    },
    ...(profile === null ? {} : { browserProfile: profile }),
  });
}
