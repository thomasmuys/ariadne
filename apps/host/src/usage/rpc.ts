import type { HostContext, HostFeature } from '../host-feature.ts';

/**
 * Usage over RPC: a run's or a conversation's totals, and their new
 * totals to every client as each model turn ends.
 */
export function usageFeature({
  workspace,
  clients,
}: HostContext): HostFeature<'usage.totals'> {
  const { usage } = workspace;
  const stop = usage.onChange((subject, totals) =>
    clients.broadcast({
      type: 'event',
      event: 'usage.changed',
      data: { subject, totals },
    }),
  );
  return {
    handlers: { 'usage.totals': (subject) => usage.totals(subject) },
    close: () => {
      stop();
      return Promise.resolve();
    },
  };
}
