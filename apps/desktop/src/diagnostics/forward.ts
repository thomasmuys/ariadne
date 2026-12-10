import {
  describeLogCall,
  type DiagnosticDetails,
  type DiagnosticLevel,
} from '@ariadne/contracts';

/** What the app sends the host for one log call. */
export interface AppDiagnostic {
  level: DiagnosticLevel;
  source: 'app';
  message: string;
  details?: DiagnosticDetails;
}

/** Most entries kept while the host is away; older ones go first. */
const MAX_WAITING = 100;

/**
 * Passes the app's own warnings and errors to the host's diagnostics log.
 * While the host is not connected they wait, at most 100, and go once it
 * is. A failed send is dropped quietly: logging it would loop.
 */
export function createForwarder({
  send,
  connected,
}: {
  send: (entry: AppDiagnostic) => Promise<unknown>;
  connected: () => boolean;
}) {
  let waiting: AppDiagnostic[] = [];

  function deliver(entry: AppDiagnostic): void {
    send(entry).catch(() => undefined);
  }

  return {
    logCall(level: DiagnosticLevel, values: readonly unknown[]): void {
      const { message, details } = describeLogCall(values);
      const entry: AppDiagnostic = {
        level,
        source: 'app',
        message,
        ...(details ? { details } : {}),
      };
      if (connected()) deliver(entry);
      else waiting = [...waiting, entry].slice(-MAX_WAITING);
    },
    /** Sends what waited; call it once the host is connected. */
    flush(): void {
      const ready = waiting;
      waiting = [];
      ready.forEach(deliver);
    },
  };
}
