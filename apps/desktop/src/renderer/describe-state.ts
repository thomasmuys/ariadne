import type { HostConnectionState } from '../host-client.ts';

export interface HostStateText {
  /** One or two words for the sidebar's footer. */
  word: string;
  /** The whole story, with the version and reasons, for Settings. */
  label: string;
  tone: 'ok' | 'pending' | 'off';
}

/** What the window says about a connection state. */
export function describeHostState(state: HostConnectionState): HostStateText {
  switch (state.status) {
    case 'connecting':
      return {
        word: 'Starting',
        label: 'Connecting to the host…',
        tone: 'pending',
      };
    case 'connected': {
      const label = `Connected to host ${state.health.hostVersion}`;
      const access = state.health.agentAccess;
      // The app works, but Claude Code and Codex cannot reach the workspace.
      if (access?.status === 'off') {
        return {
          word: 'Agent access off',
          label: `${label}. Agent access off: ${access.reason}`,
          tone: 'pending',
        };
      }
      return { word: 'Connected', label, tone: 'ok' };
    }
    case 'reconnecting':
      return {
        word: 'Reconnecting',
        label:
          `Host unavailable, retrying in ${Math.ceil(state.retryInMs / 1000)} s (attempt ${state.attempt})` +
          (state.reason ? `: ${state.reason}` : ''),
        tone: 'pending',
      };
    case 'stopped':
      return { word: 'Offline', label: 'Disconnected', tone: 'off' };
  }
}
