import type { HostConnectionState } from '../host-client.ts';

/** Short status line shown in the window for a connection state. */
export function describeHostState(state: HostConnectionState): {
  label: string;
  tone: 'ok' | 'pending' | 'off';
} {
  switch (state.status) {
    case 'connecting':
      return { label: 'Connecting to the host…', tone: 'pending' };
    case 'connected':
      return {
        label: `Connected to host ${state.health.hostVersion}`,
        tone: 'ok',
      };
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
