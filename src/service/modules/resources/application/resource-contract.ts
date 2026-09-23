import { z } from 'zod';
import { parseResourceId } from '../domain/identity.ts';
import {
  parseMediaType,
  parseOriginalName,
  parseResourceSnapshot,
} from '../domain/resource.ts';
import type { ResourceSnapshot } from '../domain/resource.ts';

function domainValue<T>(parse: (value: unknown) => T) {
  return z.unknown().transform((value, context): T => {
    try {
      return parse(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'Invalid resource field' });
      return z.NEVER;
    }
  });
}
export const resourceIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  )
  .transform(parseResourceId);
export const resourceSequenceSchema = z.number().int().nonnegative();
const positiveSequence = resourceSequenceSchema.min(1);
const resourceSnapshotSchema = domainValue(parseResourceSnapshot);
const reason = z.string().min(1).max(512);
const fieldErrors = z
  .array(
    z.strictObject({
      code: z.enum(['required', 'type', 'format', 'size', 'unknown']),
      path: z.string().max(128),
      message: z.string().max(128),
    }),
  )
  .max(8);

/** Lexical admission only. Physical path, link and identity checks remain in the store. */
function safeSourcePath(value: string): boolean {
  if (
    Array.from(value).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return false;
  const path = value.replaceAll('\\', '/');
  // A UNC share is a valid Windows absolute source; device namespaces are not.
  if (path.startsWith('//?/') || path.startsWith('//./')) return false;
  const unc = path.startsWith('//');
  const windows = /^[a-zA-Z]:\//.test(path);
  if (!windows && !path.startsWith('/')) return false;
  const rest = windows ? path.slice(3) : unc ? path.slice(2) : path.slice(1);
  const parts = rest.split('/');
  if (unc && (parts.length < 3 || !parts[0] || !parts[1])) return false;
  return (
    rest.length > 0 &&
    !rest.includes(':') &&
    parts.every((part) => part !== '' && part !== '.' && part !== '..') &&
    !/[<>"|?*]/.test(rest)
  );
}
/** Internal trusted-path command. Do not expose sourcePath over renderer IPC. */
export const importManagedCommandSchema = z.strictObject({
  kind: z.literal('import-managed'),
  expectedRevision: z.literal(0),
  sourcePath: z.string().min(1).max(32767).refine(safeSourcePath),
  originalName: z
    .string()
    .min(1)
    .max(255)
    .refine((value) => {
      try {
        parseOriginalName(value);
        return true;
      } catch {
        return false;
      }
    }),
  mediaType: z
    .string()
    .max(255)
    .refine((value) => {
      try {
        parseMediaType(value);
        return true;
      } catch {
        return false;
      }
    }),
  idempotencyKey: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9._:-]+$/)
    .refine((value) => !value.includes('\n')),
});
export type ImportManagedCommand = z.output<typeof importManagedCommandSchema>;
export function parseImportManagedCommand(
  value: unknown,
): ImportManagedCommand {
  return importManagedCommandSchema.parse(value);
}
const ready = z.strictObject({
  status: z.literal('ready'),
  resource: resourceSnapshotSchema,
});
const retryable = z.strictObject({ status: z.literal('retryable'), reason });
const invalid = z.strictObject({
  status: z.literal('invalid'),
  reason,
  fieldErrors: fieldErrors.optional(),
});
export const resourceReadSchema = z.discriminatedUnion('status', [
  ready,
  z.strictObject({ status: z.literal('missing') }),
  z.strictObject({ status: z.literal('unsupported'), reason }),
  invalid,
  retryable,
]);
export type ResourceRead = z.output<typeof resourceReadSchema>;
export const resourceResolutionSchema = z.discriminatedUnion('status', [
  ready,
  z.strictObject({
    status: z.literal('missing-object'),
    resource: resourceSnapshotSchema,
  }),
  z.strictObject({
    status: z.literal('corrupt-object'),
    resource: resourceSnapshotSchema,
  }),
  z.strictObject({ status: z.literal('missing-resource') }),
  invalid,
  retryable,
]);
export type ResourceResolution = z.output<typeof resourceResolutionSchema>;
/** Bounded internal byte reader. No physical path or Node handle escapes. */
export interface ResourceReader {
  /** Infra accepts 1 through 1 MiB and returns null at end of file. */
  read(maxBytes: number): Uint8Array | null;
  close(): void;
}
/** Internal verified open result; never serialize a reader to renderer IPC. */
export type ResourceOpen =
  | {
      readonly status: 'ready';
      readonly resource: ResourceSnapshot;
      readonly reader: ResourceReader;
    }
  | Exclude<ResourceResolution, { status: 'ready' }>;
export const resourceImportedSchema = z.strictObject({
  status: z.literal('imported'),
  resource: resourceSnapshotSchema,
  sequence: positiveSequence,
});
export type ResourceImported = z.output<typeof resourceImportedSchema>;
export const resourceWriteSchema = z.discriminatedUnion('status', [
  resourceImportedSchema,
  z.strictObject({
    status: z.literal('replayed'),
    resource: resourceSnapshotSchema,
    sequence: positiveSequence,
  }),
  invalid,
  retryable,
]);
export type ResourceWrite = z.output<typeof resourceWriteSchema>;
export const resourceNotificationSchema = z.strictObject({
  sequence: positiveSequence,
  resourceId: resourceIdSchema,
  revision: positiveSequence,
});
export type ResourceNotification = z.output<typeof resourceNotificationSchema>;
export const resourceNotificationsSchema = z.array(resourceNotificationSchema);
