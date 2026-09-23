import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  allocateResourceId,
  allocateStageId,
  objectKeyForDigest,
  parseImportManagedCommand,
  parseObjectKey,
  parseResourceId,
  parseResourceSnapshot,
  parseSha256Digest,
  resourceReadSchema,
  resourceResolutionSchema,
  resourceWriteSchema,
  type ResourceId,
  type StageId,
} from '../src/service/modules/resources/index.ts';
import type { ItemId } from '../src/service/modules/content/index.ts';

const resourceId = parseResourceId('f13705fb-300c-4ed6-811c-e339d95791b3');
const digest = parseSha256Digest('a'.repeat(64));
const snapshot = {
  id: resourceId,
  objectKey: objectKeyForDigest(digest),
  sha256: digest,
  byteLength: 42,
  originalName: 'reference.png',
  mediaType: 'image/png',
  revision: 1,
  createdAt: '2026-09-23T10:00:00.000Z',
  updatedAt: '2026-09-23T10:00:00.000Z',
};

test('resource and stage identities are opaque and separate from content identity', () => {
  const resources = Array.from({ length: 1000 }, () =>
    allocateResourceId(randomUUID),
  );
  expect(new Set(resources).size).toBe(resources.length);
  expect(allocateStageId(randomUUID)).toMatch(/^[0-9a-f-]{36}$/);
  const stringIsResourceId: string extends ResourceId ? true : false = false;
  const itemIsResourceId: ItemId extends ResourceId ? true : false = false;
  const stageIsResourceId: StageId extends ResourceId ? true : false = false;
  expect([stringIsResourceId, itemIsResourceId, stageIsResourceId]).toEqual([
    false,
    false,
    false,
  ]);
  expect(() => parseResourceId('ariadne:item:reference')).toThrow();
  expect(() => parseResourceId(`${resourceId}\n`)).toThrow();
  expect(() => parseSha256Digest(`${digest}\n`)).toThrow();
});

test('managed object keys have one digest-derived form and reject path traversal', () => {
  expect(snapshot.objectKey).toBe(`sha256/aa/${'a'.repeat(64)}`);
  expect(parseObjectKey(snapshot.objectKey)).toBe(snapshot.objectKey);
  for (const bad of [
    '../reference.png',
    `sha256/../${digest}`,
    `sha256/bb/${digest}`,
    `sha256/aa/${digest}/other`,
    `sha256\\aa\\${digest}`,
    digest.toUpperCase(),
    `sha256/aa/${digest.toUpperCase()}`,
    `sha256/aa/${digest}\n`,
  ])
    expect(() => parseObjectKey(bad)).toThrow('Invalid object key');
});

test('resource metadata retains original identity while rejecting altered object references', () => {
  expect(parseResourceSnapshot(snapshot)).toEqual(snapshot);
  expect(() =>
    parseResourceSnapshot({ ...snapshot, sha256: 'b'.repeat(64) }),
  ).toThrow('Resource key does not match digest');
  expect(() =>
    parseResourceSnapshot({ ...snapshot, objectKey: '../other' }),
  ).toThrow('Invalid object key');
  expect(() => parseResourceSnapshot({ ...snapshot, revision: 0 })).toThrow(
    'Invalid resource revision',
  );
  expect(() => parseResourceSnapshot({ ...snapshot, byteLength: -1 })).toThrow(
    'Invalid resource byte length',
  );
  expect(() =>
    parseResourceSnapshot({ ...snapshot, originalName: '../file' }),
  ).toThrow('Invalid resource original name');
});

test('internal import command validates metadata without exposing a managed path', () => {
  const command = {
    kind: 'import-managed',
    expectedRevision: 0,
    sourcePath: 'C:\\Sources\\reference.png',
    originalName: 'reference.png',
    mediaType: 'image/png',
    idempotencyKey: 'import-1',
  };
  expect(parseImportManagedCommand(command)).toEqual(command);
  expect(
    parseImportManagedCommand({
      ...command,
      sourcePath: '\\\\fileserver\\share\\reference.png',
    }).sourcePath,
  ).toBe('\\\\fileserver\\share\\reference.png');
  for (const bad of [
    { ...command, sourcePath: '' },
    { ...command, sourcePath: 'C:\\bad\0name' },
    { ...command, mediaType: 'image/png; charset=utf-8' },
    { ...command, idempotencyKey: 'bad key' },
    { ...command, sourcePath: '\\\\?\\C:\\source.txt' },
    { ...command, sourcePath: '\\\\fileserver\\share\\..\\reference.png' },
    { ...command, sourcePath: '\\\\fileserver\\share' },
    { ...command, unexpected: true },
  ])
    expect(() => parseImportManagedCommand(bad)).toThrow();
});

test('resource result schemas reject unknown fields and malformed snapshots', () => {
  expect(
    resourceReadSchema.safeParse({ status: 'ready', resource: snapshot })
      .success,
  ).toBe(true);
  expect(
    resourceResolutionSchema.safeParse({
      status: 'invalid',
      reason: 'Invalid ID',
      fieldErrors: [
        {
          code: 'format',
          path: 'resourceId',
          message: 'This field has an invalid format.',
        },
      ],
    }).success,
  ).toBe(true);
  expect(
    resourceWriteSchema.safeParse({
      status: 'imported',
      resource: snapshot,
      sequence: 1,
    }).success,
  ).toBe(true);
  for (const result of [
    { status: 'ready', resource: { ...snapshot, objectKey: '../other' } },
    { status: 'ready', resource: snapshot, sourcePath: 'C:\\private' },
  ])
    expect(resourceReadSchema.safeParse(result).success).toBe(false);
  expect(
    resourceWriteSchema.safeParse({
      status: 'imported',
      resource: snapshot,
      sequence: 0,
    }).success,
  ).toBe(false);
});
