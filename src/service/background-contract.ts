import type { StoreStatus } from './infrastructure/sqlite-store.ts';
import type {
  NoteRead,
  NoteWrite,
  NoteListEntry,
  NoteNotification,
} from './modules/content/index.ts';
import type {
  ResourceRead,
  ResourceResolution,
  ResourceWrite,
  ResourceNotification,
} from './modules/resources/index.ts';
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
  | { readonly kind: 'storage-status' }
  | { readonly kind: 'note-command'; readonly command: unknown }
  | { readonly kind: 'note-read'; readonly itemId: string }
  | { readonly kind: 'note-list' }
  | { readonly kind: 'note-notifications'; readonly after: number }
  | { readonly kind: 'resource-import'; readonly command: unknown }
  | { readonly kind: 'resource-read'; readonly resourceId: string }
  | { readonly kind: 'resource-resolve'; readonly resourceId: string }
  | { readonly kind: 'resource-notifications'; readonly after: number };
export type JobValue =
  | string
  | NativeProbeEvidence
  | StoreStatus
  | NoteRead
  | NoteWrite
  | readonly NoteListEntry[]
  | readonly NoteNotification[]
  | ResourceRead
  | ResourceResolution
  | ResourceWrite
  | readonly ResourceNotification[];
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
