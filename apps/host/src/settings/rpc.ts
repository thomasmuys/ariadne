import type { HostContext, HostFeature } from '../host-feature.ts';
import type { CalendarTools } from '../calendars/mcp.ts';
import { Settings } from './store.ts';

export function settingsFeature(
  { clients, dataFolder }: HostContext,
  calendars: CalendarTools,
): HostFeature<'settings.get' | 'settings.change'> & {
  agentTools: { settings: Settings };
} {
  const settings = new Settings(dataFolder, calendars, (data) =>
    clients.broadcast({ type: 'event', event: 'settings.changed', data }),
  );
  return {
    agentTools: { settings },
    handlers: {
      'settings.get': ({ initial }) => settings.get(initial),
      'settings.change': (change) => settings.change(change),
    },
  };
}
