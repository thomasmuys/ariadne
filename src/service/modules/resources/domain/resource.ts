import {
  objectKeyForDigest,
  parseObjectKey,
  parseResourceId,
  parseSha256Digest,
  type ObjectKey,
  type ResourceId,
  type Sha256Digest,
} from './identity.ts';

/** Metadata has its own durable identity; the original's bytes never change. */
export interface ResourceSnapshot {
  readonly id: ResourceId;
  readonly objectKey: ObjectKey;
  readonly sha256: Sha256Digest;
  readonly byteLength: number;
  readonly originalName: string;
  readonly mediaType: string;
  readonly revision: number;
  /** UTC ISO-8601 with milliseconds. */
  readonly createdAt: string;
  readonly updatedAt: string;
}

const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const mediaTypePattern =
  /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

export function parseOriginalName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 255 ||
    value === '.' ||
    value === '..'
  )
    throw new Error('Invalid resource original name');
  for (const character of value) {
    if (
      character === '/' ||
      character === '\\' ||
      character.charCodeAt(0) < 32 ||
      character.charCodeAt(0) === 127
    )
      throw new Error('Invalid resource original name');
  }
  return value;
}

export function parseMediaType(value: unknown): string {
  if (typeof value !== 'string' || mediaTypePattern.exec(value)?.[0] !== value)
    throw new Error('Invalid resource media type');
  return value;
}

export function parseByteLength(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('Invalid resource byte length');
  return value;
}

function parseInstant(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !instant.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new Error('Invalid resource timestamp');
  return value;
}

/** Check untrusted persisted metadata without rewriting or normalizing it. */
export function parseResourceSnapshot(value: unknown): ResourceSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('Invalid resource snapshot');
  const fields = value as Record<string, unknown>;
  const keys = [
    'id',
    'objectKey',
    'sha256',
    'byteLength',
    'originalName',
    'mediaType',
    'revision',
    'createdAt',
    'updatedAt',
  ];
  if (
    Object.keys(fields).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(fields, key))
  )
    throw new Error('Invalid resource snapshot fields');
  const sha256 = parseSha256Digest(fields.sha256);
  const objectKey = parseObjectKey(fields.objectKey);
  if (objectKey !== objectKeyForDigest(sha256))
    throw new Error('Resource key does not match digest');
  const createdAt = parseInstant(fields.createdAt);
  const updatedAt = parseInstant(fields.updatedAt);
  if (updatedAt < createdAt)
    throw new Error('Resource update precedes creation');
  if (
    typeof fields.revision !== 'number' ||
    !Number.isSafeInteger(fields.revision) ||
    fields.revision < 1
  )
    throw new Error('Invalid resource revision');
  return {
    id: parseResourceId(fields.id),
    objectKey,
    sha256,
    byteLength: parseByteLength(fields.byteLength),
    originalName: parseOriginalName(fields.originalName),
    mediaType: parseMediaType(fields.mediaType),
    revision: fields.revision,
    createdAt,
    updatedAt,
  };
}
