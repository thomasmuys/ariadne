import type { HostConnectionState } from '../host-client.ts';

export interface HostStateText {
  /** One or two words: the status icon's name and its panel's headline. */
  word: string;
  /** The whole story, with the version and reasons, for Settings. */
  label: string;
  /** What the status panel says under the word: the version or the reason. */
  detail: string;
  tone: 'ok' | 'pending' | 'off';
}

/** What the window says about a connection state. */
export function describeHostState(state: HostConnectionState): HostStateText {
  switch (state.status) {
    case 'connecting':
      return {
        word: 'Starting',
        label: 'Connecting to the host…',
        detail: 'Starting the background service that keeps your workspace.',
        tone: 'pending',
      };
    case 'connected': {
      const version = state.health.hostVersion;
      const label = `Connected to host ${version}`;
      const access = state.health.agentAccess;
      // The app works, but Claude Code and Codex cannot reach the workspace.
      if (access?.status === 'off') {
        return {
          word: 'Agent access off',
          label: `${label}. Agent access off: ${access.reason}`,
          detail: `Agents connected over MCP can't reach your workspace: ${access.reason.replace(/\.$/, '')}.`,
          tone: 'pending',
        };
      }
      return {
        word: 'Connected',
        label,
        detail: `Host ${version}`,
        tone: 'ok',
      };
    }
    case 'reconnecting': {
      const retry =
        `retrying in ${Math.ceil(state.retryInMs / 1000)} s (attempt ${state.attempt})` +
        (state.reason ? `: ${state.reason}` : '');
      return {
        word: 'Reconnecting',
        label: `Host unavailable, ${retry}`,
        detail: `The background service isn't answering, ${retry}. Changes wait until it is back.`,
        tone: 'pending',
      };
    }
    case 'stopped':
      return {
        word: 'Offline',
        label: 'Disconnected',
        detail: 'Not connected to the background service.',
        tone: 'off',
      };
  }
}
