import { z } from 'zod';
import {
  noteCommandInputSchema,
  noteReadInputSchema,
  noteReadResultSchema,
  noteWriteResultSchema,
  noteListResultSchema,
  noteChangesResultSchema,
  containerCommandSchema,
  containerReadSchema,
  containerWriteSchema,
  containerListSchema,
  membershipCommandSchema,
  membershipReadSchema,
  membershipWriteSchema,
  membershipListSchema,
  uuidV4Schema,
  groupedCommandSchema,
  groupedWriteSchema,
} from '../contracts/index.ts';
import type {
  GroupedWrite,
  ContainerRead,
  ContainerView,
  ContainerWrite,
  MembershipEntry,
  MembershipView,
  MembershipWrite,
} from '../contracts/index.ts';
import {
  importManagedCommandSchema,
  resourceReadSchema,
  resourceWriteSchema,
  resourceResolutionSchema,
  resourceNotificationsSchema,
  resourceIdSchema,
} from './modules/resources/index.ts';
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
  | { readonly kind: 'grouped-command'; readonly command: unknown }
  | { readonly kind: 'note-read'; readonly itemId: string }
  | { readonly kind: 'note-list' }
  | { readonly kind: 'note-notifications'; readonly after: number }
  | { readonly kind: 'container-command'; readonly command: unknown }
  | { readonly kind: 'container-read'; readonly itemId: string }
  | { readonly kind: 'container-list' }
  | { readonly kind: 'membership-command'; readonly command: unknown }
  | {
      readonly kind: 'membership-read';
      readonly containerId: string;
      readonly memberId: string;
    }
  | { readonly kind: 'membership-list'; readonly containerId: string }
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
  | GroupedWrite
  | readonly NoteListEntry[]
  | readonly NoteNotification[]
  | ContainerRead
  | ContainerWrite
  | readonly ContainerView[]
  | MembershipView
  | MembershipWrite
  | readonly MembershipEntry[]
  | ResourceRead
  | ResourceResolution
  | ResourceWrite
  | readonly ResourceNotification[];
export type JobErrorCode =
  | 'invalid-job'
  | 'forbidden'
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
        forbidden: 'The operation is not authorized.',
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
const sequence = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const requestId = sequence.min(1);
const path = z
  .string()
  .min(1)
  .max(32_768)
  .refine((value) => !value.includes('\0'));
const phase = z.enum(['create', 'reopen', 'fail', 'recover']);
export const backgroundJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('checksum'),
    text: z.string().max(1_048_576),
    rounds: z.number().int().min(1).max(10_000_000),
  }),
  z.strictObject({
    kind: z.literal('native-probe'),
    options: z.strictObject({
      directory: path,
      migrationsDirectory: path,
      phase,
    }),
  }),
  z.strictObject({ kind: z.literal('storage-status') }),
  z.strictObject({
    kind: z.literal('note-command'),
    command: noteCommandInputSchema,
  }),
  z.strictObject({
    kind: z.literal('grouped-command'),
    command: groupedCommandSchema,
  }),
  z.strictObject({
    kind: z.literal('note-read'),
    itemId: noteReadInputSchema,
  }),
  z.strictObject({ kind: z.literal('note-list') }),
  z.strictObject({ kind: z.literal('note-notifications'), after: sequence }),
  z.strictObject({
    kind: z.literal('container-command'),
    command: containerCommandSchema,
  }),
  z.strictObject({ kind: z.literal('container-read'), itemId: uuidV4Schema }),
  z.strictObject({ kind: z.literal('container-list') }),
  z.strictObject({
    kind: z.literal('membership-command'),
    command: membershipCommandSchema,
  }),
  z.strictObject({
    kind: z.literal('membership-read'),
    containerId: uuidV4Schema,
    memberId: uuidV4Schema,
  }),
  z.strictObject({
    kind: z.literal('membership-list'),
    containerId: uuidV4Schema,
  }),
  z.strictObject({
    kind: z.literal('resource-import'),
    command: importManagedCommandSchema,
  }),
  z.strictObject({
    kind: z.literal('resource-read'),
    resourceId: resourceIdSchema,
  }),
  z.strictObject({
    kind: z.literal('resource-resolve'),
    resourceId: resourceIdSchema,
  }),
  z.strictObject({
    kind: z.literal('resource-notifications'),
    after: sequence,
  }),
]);
export const workerMessageSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('shutdown') }),
  z.strictObject({
    kind: z.literal('run'),
    id: requestId,
    job: backgroundJobSchema,
    cancellation: z
      .instanceof(SharedArrayBuffer)
      .refine((value) => value.byteLength === 4),
  }),
]);
const nativeProbeEvidenceSchema = z.strictObject({
  phase,
  databasePath: path,
  priorFormatPath: path,
  sqliteVersion: z.string().min(1).max(100),
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  migrationCount: sequence,
  row: z.strictObject({
    id: z.string(),
    payload: z.string(),
    note: z.string().nullable(),
  }),
  integrityCheck: z.literal('ok'),
  rollbackVerified: z.boolean(),
  expectedMigrationError: z.string().nullable(),
});
const resultSchemas = {
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
  'native-probe': nativeProbeEvidenceSchema,
  'storage-status': z.strictObject({
    schemaVersion: sequence.min(1),
    foreignKeys: z.literal(true),
  }),
  'note-command': noteWriteResultSchema,
  'grouped-command': groupedWriteSchema,
  'note-read': noteReadResultSchema,
  'note-list': noteListResultSchema,
  'note-notifications': noteChangesResultSchema,
  'container-command': containerWriteSchema,
  'container-read': containerReadSchema,
  'container-list': containerListSchema,
  'membership-command': membershipWriteSchema,
  'membership-read': membershipReadSchema,
  'membership-list': membershipListSchema,
  'resource-import': resourceWriteSchema,
  'resource-read': resourceReadSchema,
  'resource-resolve': resourceResolutionSchema,
  'resource-notifications': resourceNotificationsSchema,
} satisfies Record<BackgroundJob['kind'], z.ZodType>;
const resultEnvelopeSchema = z.strictObject({
  id: requestId,
  result: z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), value: z.unknown() }),
    z.strictObject({
      ok: z.literal(false),
      error: z.strictObject({
        code: z.enum([
          'invalid-job',
          'forbidden',
          'queue-full',
          'cancelled',
          'operation-failed',
          'worker-failed',
          'shutting-down',
        ]),
        message: z.string().max(500),
      }),
    }),
  ]),
});
/** Invalid or mismatched replies settle the active work as worker failure. */
export function parseWorkerReply(
  value: unknown,
  id: number,
  kind: BackgroundJob['kind'],
): JobResult | undefined {
  const envelope = resultEnvelopeSchema.safeParse(value);
  if (!envelope.success || envelope.data.id !== id) return undefined;
  const result = envelope.data.result;
  if (!result.ok) return jobFailure(result.error.code);
  const parsed = resultSchemas[kind].safeParse(result.value);
  return parsed.success ? { ok: true, value: parsed.data } : undefined;
}
