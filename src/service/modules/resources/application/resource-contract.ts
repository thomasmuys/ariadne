import { parseMediaType, parseOriginalName } from '../domain/resource.ts';
import type { ResourceSnapshot } from '../domain/resource.ts';

/** Internal trusted-path command. Do not expose sourcePath over renderer IPC. */
export interface ImportManagedCommand {
  readonly kind: 'import-managed';
  readonly sourcePath: string;
  readonly originalName: string;
  readonly mediaType: string;
  readonly idempotencyKey: string;
}

const idempotencyKeyPattern = /^[a-zA-Z0-9._:-]{1,128}$/;

export function parseImportManagedCommand(
  value: unknown,
): ImportManagedCommand {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid resource import command');
  const fields = value as Record<string, unknown>;
  const keys = [
    'kind',
    'sourcePath',
    'originalName',
    'mediaType',
    'idempotencyKey',
  ];
  if (
    Object.keys(fields).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(fields, key)) ||
    fields.kind !== 'import-managed' ||
    typeof fields.sourcePath !== 'string' ||
    fields.sourcePath.length === 0 ||
    fields.sourcePath.includes('\0') ||
    typeof fields.idempotencyKey !== 'string' ||
    idempotencyKeyPattern.exec(fields.idempotencyKey)?.[0] !==
      fields.idempotencyKey
  )
    throw new Error('Invalid resource import command');
  return {
    kind: 'import-managed',
    sourcePath: fields.sourcePath,
    originalName: parseOriginalName(fields.originalName),
    mediaType: parseMediaType(fields.mediaType),
    idempotencyKey: fields.idempotencyKey,
  };
}

export type ResourceRead =
  | { readonly status: 'ready'; readonly resource: ResourceSnapshot }
  | { readonly status: 'missing' }
  | { readonly status: 'unsupported'; readonly reason: string }
  | { readonly status: 'retryable'; readonly reason: string };

export type ResourceResolution =
  | { readonly status: 'ready'; readonly resource: ResourceSnapshot }
  | {
      readonly status: 'missing-object' | 'corrupt-object';
      readonly resource: ResourceSnapshot;
    }
  | { readonly status: 'missing-resource' }
  | { readonly status: 'retryable'; readonly reason: string };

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
  | {
      readonly status: 'missing-object' | 'corrupt-object';
      readonly resource: ResourceSnapshot;
    }
  | { readonly status: 'missing-resource' }
  | { readonly status: 'retryable'; readonly reason: string };

export type ResourceImported = {
  readonly status: 'imported';
  readonly resource: ResourceSnapshot;
  readonly sequence: number;
};

export type ResourceWrite =
  | ResourceImported
  | {
      readonly status: 'replayed';
      readonly resource: ResourceSnapshot;
      readonly sequence: number;
    }
  | { readonly status: 'invalid' | 'retryable'; readonly reason: string };

export interface ResourceNotification {
  readonly sequence: number;
  readonly resourceId: string;
  readonly revision: number;
}
