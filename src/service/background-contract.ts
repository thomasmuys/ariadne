import type { StoreStatus } from './infrastructure/sqlite-store.ts';
import type {
  NativeProbeEvidence,
  NativeProbeOptions,
} from './infrastructure/native-probe.ts';

/** Internal application boundary; never accepts renderer-supplied paths or code. */
export type BackgroundJob =
  | {
      readonly kind: 'checksum';
      readonly text: string;
      readonly rounds: number;
    }
  | { readonly kind: 'native-probe'; readonly options: NativeProbeOptions }
  | { readonly kind: 'storage-status' };
export type JobValue = string | NativeProbeEvidence | StoreStatus;
export type JobErrorCode =
  | 'invalid-job'
  | 'queue-full'
  | 'cancelled'
  | 'operation-failed'
  | 'worker-failed'
  | 'shutting-down';
export type JobResult =
  | { readonly ok: true; readonly value: JobValue }
  | {
      readonly ok: false;
      readonly error: { readonly code: JobErrorCode; readonly message: string };
    };
export interface JobHandle {
  readonly result: Promise<JobResult>;
  cancel(): void;
}
export function jobFailure(code: JobErrorCode): JobResult {
  return {
    ok: false,
    error: {
      code,
      message: {
        'invalid-job': 'The background request is invalid.',
        'queue-full': 'Background work is busy. Try again later.',
        cancelled: 'The operation was cancelled.',
        'operation-failed':
          'The operation failed. No automatic retry was attempted.',
        'worker-failed':
          'The background worker stopped. Check the operation before retrying.',
        'shutting-down': 'The application is closing.',
      }[code],
    },
  };
}
