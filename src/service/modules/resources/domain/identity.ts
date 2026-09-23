/** Resource IDs identify catalog records, independently of item IDs and bytes. */
declare const resourceIdBrand: unique symbol;
export type ResourceId = string & { readonly [resourceIdBrand]: true };

const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function parseResourceId(value: unknown): ResourceId {
  if (typeof value !== 'string' || value.length !== 36 || !uuidV4.test(value))
    throw new Error('Invalid resource ID');
  return value as ResourceId;
}

/** Inject a cryptographically random UUIDv4 source at the infrastructure edge. */
export function allocateResourceId(randomUuid: () => string): ResourceId {
  return parseResourceId(randomUuid());
}

/** A temporary staging identity is distinct from a durable resource identity. */
declare const stageIdBrand: unique symbol;
export type StageId = string & { readonly [stageIdBrand]: true };

export function parseStageId(value: unknown): StageId {
  if (typeof value !== 'string' || value.length !== 36 || !uuidV4.test(value))
    throw new Error('Invalid resource stage ID');
  return value as StageId;
}

export function allocateStageId(randomUuid: () => string): StageId {
  return parseStageId(randomUuid());
}

declare const sha256Brand: unique symbol;
export type Sha256Digest = string & { readonly [sha256Brand]: true };
const sha256Pattern = /^[0-9a-f]{64}$/;

export function parseSha256Digest(value: unknown): Sha256Digest {
  if (
    typeof value !== 'string' ||
    value.length !== 64 ||
    !sha256Pattern.test(value)
  )
    throw new Error('Invalid SHA-256 digest');
  return value as Sha256Digest;
}

/** The only managed original key shape. Never accept a caller-supplied path. */
declare const objectKeyBrand: unique symbol;
export type ObjectKey = string & { readonly [objectKeyBrand]: true };

export function objectKeyForDigest(digest: Sha256Digest): ObjectKey {
  const checked = parseSha256Digest(digest);
  return `sha256/${checked.slice(0, 2)}/${checked}` as ObjectKey;
}

export function parseObjectKey(value: unknown): ObjectKey {
  if (typeof value !== 'string') throw new Error('Invalid object key');
  const match = /^sha256\/([0-9a-f]{2})\/([0-9a-f]{64})$/.exec(value);
  if (!match || match[1] !== match[2]?.slice(0, 2))
    throw new Error('Invalid object key');
  const key = objectKeyForDigest(parseSha256Digest(match[2]));
  if (value !== key) throw new Error('Invalid object key');
  return key;
}
