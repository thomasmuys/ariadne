import type { HostConnectionState } from '../host-client.ts';

/** Short status line shown in the window for a connection state. */
export function describeHostState(state: HostConnectionState): {
  label: string;
  tone: 'ok' | 'pending' | 'off';
} {
  switch (state.status) {
    case 'connecting':
      return { label: 'Connecting to the host…', tone: 'pending' };
    case 'connected': {
      const label = `Connected to host ${state.health.hostVersion}`;
      const access = state.health.agentAccess;
      // The app works, but Claude Code and Codex cannot reach the workspace.
      if (access?.status === 'off') {
        return {
          label: `${label}. Agent access off: ${access.reason}`,
          tone: 'pending',
        };
      }
      return { label, tone: 'ok' };
    }
    case 'reconnecting':
      return {
        label:
          `Host unavailable, retrying in ${Math.ceil(state.retryInMs / 1000)} s (attempt ${state.attempt})` +
          (state.reason ? `: ${state.reason}` : ''),
        tone: 'pending',
      };
    case 'stopped':
      return { label: 'Disconnected', tone: 'off' };
  }
}
