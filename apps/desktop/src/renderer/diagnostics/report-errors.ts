import { describeLogCall } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';

type ReportApi = Pick<AriadneBridge, 'call'>;

/**
 * Sends the window's uncaught errors and unhandled rejections to the
 * diagnostics log, as source `window`. The host redacts them and limits how
 * many one source adds a minute. A report that fails is dropped: reporting
 * that would loop. Returns what stops it.
 */
export function reportWindowErrors(
  api: ReportApi,
  target: Window = window,
): () => void {
  const report = (message: string, reason: unknown) => {
    const described = describeLogCall([message, reason]);
    api
      .call('diagnostics.record', {
        level: 'error',
        source: 'window',
        message: described.message,
        ...(described.details ? { details: described.details } : {}),
      })
      .catch(() => undefined);
  };
  const onError = (event: ErrorEvent) =>
    report(event.message || 'An error in the window', event.error);
  const onRejection = (event: PromiseRejectionEvent) =>
    report('A promise in the window failed', event.reason);
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
