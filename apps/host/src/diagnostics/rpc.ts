import type { HostContext, HostFeature } from '../host-feature.ts';

/** The diagnostics log: the app's windows list it, and the app adds to it. */
export function diagnosticsFeature({
  diagnostics,
}: HostContext): HostFeature<'diagnostics.list' | 'diagnostics.record'> {
  return {
    handlers: {
      'diagnostics.list': (params) => diagnostics.list(params),
      'diagnostics.record': (params) => {
        diagnostics.record(params);
        return {};
      },
    },
    agentTools: { diagnostics },
  };
}
