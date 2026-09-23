import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { createLocalResourceOperations } from '../src/service/infrastructure/resource-composition.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
  type Authorization,
} from '../src/service/application.ts';
import {
  allocateResourceId,
  allocateStageId,
  createResourceOperations,
  type ImportManagedCommand,
  type ManagedObjects,
  type ResourceImported,
  type ResourceWrite,
} from '../src/service/modules/resources/index.ts';
import {
  ManagedObjectStore,
  SqliteResourceRepository,
} from '../src/service/modules/resources/infrastructure/index.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const bytes = Buffer.from('An immutable original with a stable identity.');

function command(sourcePath: string, key: string): ImportManagedCommand {
  return {
    kind: 'import-managed',
    expectedRevision: 0,
    sourcePath,
    originalName: 'reference.txt',
    mediaType: 'text/plain',
    idempotencyKey: key,
  };
}

function accepted(result: ResourceWrite): ResourceImported {
  if (result.status !== 'imported')
    throw new Error(`Expected import, got ${result.status}`);
  return result;
}

function authority() {
  return {
    actor: 'test-user',
    authorship: {
      kind: 'human' as const,
      identity: 'test-user',
      externalSessionId: null,
    },
    now: () => '2026-09-23T10:00:00.000Z',
    uuid: randomUUID,
    fingerprint: (value: string) =>
      createHash('sha256').update(value).digest('hex'),
  };
}

function failingObjects(
  objects: ManagedObjectStore,
  failure: 'stage' | 'publish',
): ManagedObjects {
  return {
    isAbsoluteSourcePath: (sourcePath) =>
      objects.isAbsoluteSourcePath(sourcePath),
    stage(sourcePath, stageId) {
      const staged = objects.stage(sourcePath, stageId);
      if (failure === 'stage')
        throw new Error('Simulated interruption after staging');
      return staged;
    },
    verifyStage: (stageId, hash, length) =>
      objects.verifyStage(stageId, hash, length),
    publish(stageId, hash, length) {
      const published = objects.publish(stageId, hash, length);
      if (failure === 'publish')
        throw new Error('Simulated lost publish acknowledgement');
      return published;
    },
    verify: (hash, length) => objects.verify(hash, length),
    verifyDurable: (hash, length) => objects.verifyDurable(hash, length),
    retirePublishedStage(stageId, hash, length) {
      objects.retirePublishedStage(stageId, hash, length);
    },
    open: (hash, length) => objects.open(hash, length),
  };
}

function recordingObjects(
  objects: ManagedObjectStore,
  stagedIds: string[],
  beforeRetire?: () => void,
): ManagedObjects {
  return {
    isAbsoluteSourcePath: (sourcePath) =>
      objects.isAbsoluteSourcePath(sourcePath),
    stage(sourcePath, stageId) {
      stagedIds.push(stageId);
      return objects.stage(sourcePath, stageId);
    },
    verifyStage: (stageId, hash, length) =>
      objects.verifyStage(stageId, hash, length),
    publish: (stageId, hash, length) => objects.publish(stageId, hash, length),
    verify: (hash, length) => objects.verify(hash, length),
    verifyDurable: (hash, length) => objects.verifyDurable(hash, length),
    retirePublishedStage(stageId, hash, length) {
      beforeRetire?.();
      objects.retirePublishedStage(stageId, hash, length);
    },
    open: (hash, length) => objects.open(hash, length),
  };
}

test('rejects malformed resource commands and IDs before durable or object work', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    const invalid = operations.importManaged({
      ...command(join(sqlite.root, 'source.txt'), 'invalid-shape'),
      sourcePath: `${sqlite.root}\\..\\outside.txt`,
    });
    expect(invalid).toMatchObject({
      status: 'invalid',
      fieldErrors: [{ path: 'sourcePath' }],
    });
    for (const expectedRevision of [undefined, 1]) {
      expect(
        operations.importManaged({
          ...command(join(sqlite.root, 'source.txt'), 'invalid-revision'),
          expectedRevision,
        }),
      ).toMatchObject({
        status: 'invalid',
        fieldErrors: [{ path: 'expectedRevision' }],
      });
    }
    expect(operations.read('../bad')).toMatchObject({
      status: 'invalid',
      fieldErrors: [{ path: 'resourceId' }],
    });
    expect(operations.resolve('../bad').status).toBe('invalid');
    expect(operations.open('../bad').status).toBe('invalid');
    expect(operations.read('00000000-0000-4000-8000-000000000000')).toEqual({
      status: 'missing',
    });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_import_intents'),
      ),
    ).toEqual({ count: 0 });
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual([]);
  } finally {
    store.close();
  }
});

test('imports two resource identities backed by one immutable object and replays after source loss', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const stagedIds: string[] = [];
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      recordingObjects(
        new ManagedObjectStore(sqlite.resourcesDirectory),
        stagedIds,
      ),
      authority(),
    );
    const first = accepted(operations.importManaged(command(source, 'first')));
    const second = accepted(
      operations.importManaged(command(source, 'second')),
    );
    expect(first.resource.id).not.toBe(second.resource.id);
    expect(first.resource.sha256).toBe(second.resource.sha256);
    expect(first.resource.objectKey).toBe(second.resource.objectKey);
    expect(stagedIds).toHaveLength(2);
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual([]);
    const objectPath = join(
      sqlite.resourcesDirectory,
      'objects',
      first.resource.sha256.slice(0, 2),
      first.resource.sha256,
    );
    for (const stageId of stagedIds) {
      const retiredPath = join(
        sqlite.resourcesDirectory,
        'staging',
        `${stageId}.part`,
      );
      expect(existsSync(retiredPath)).toBe(false);
      writeFileSync(retiredPath, Buffer.alloc(bytes.length, 0), { flag: 'wx' });
      expect(readFileSync(objectPath)).toEqual(bytes);
      rmSync(retiredPath);
    }
    expect(operations.resolve(first.resource.id)).toEqual({
      status: 'ready',
      resource: first.resource,
    });
    expect(operations.notifications(0)).toEqual([
      { sequence: first.sequence, resourceId: first.resource.id, revision: 1 },
      {
        sequence: second.sequence,
        resourceId: second.resource.id,
        revision: 1,
      },
    ]);
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_objects'),
      ),
    ).toEqual({ count: 1 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_revisions'),
      ),
    ).toEqual({ count: 2 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_change_sets'),
      ),
    ).toEqual({ count: 2 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_receipts'),
      ),
    ).toEqual({ count: 2 });
    rmSync(source);
    expect(operations.importManaged(command(source, 'first'))).toEqual({
      ...first,
      status: 'replayed',
    });
    writeFileSync(source, 'changed source bytes');
    expect(operations.importManaged(command(source, 'second'))).toEqual({
      ...second,
      status: 'replayed',
    });
    expect(
      operations.importManaged({
        ...command(source, 'first'),
        originalName: 'other.txt',
      }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_outbox'),
      ),
    ).toEqual({ count: 2 });
  } finally {
    store.close();
  }
});

test('accepts a verified dedup object while preserving a separate corrupted stage', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const repository = new SqliteResourceRepository(store);
    const first = accepted(
      createResourceOperations(repository, objects, authority()).importManaged(
        command(source, 'dedup-original'),
      ),
    );
    const stagedIds: string[] = [];
    const badBytes = Buffer.alloc(bytes.length, 0);
    const dedup = createResourceOperations(
      repository,
      recordingObjects(objects, stagedIds, () => {
        const stageId = stagedIds[0];
        if (!stageId) throw new Error('Expected a dedup stage');
        writeFileSync(
          join(sqlite.resourcesDirectory, 'staging', `${stageId}.part`),
          badBytes,
        );
      }),
      authority(),
    );
    const second = accepted(
      dedup.importManaged(command(source, 'dedup-corrupt-stage')),
    );
    expect(second.resource.id).not.toBe(first.resource.id);
    expect(second.resource.sha256).toBe(first.resource.sha256);
    expect(stagedIds).toHaveLength(1);
    const retainedStageId = stagedIds[0];
    if (!retainedStageId) throw new Error('Expected a retained dedup stage');
    expect(
      readFileSync(
        join(sqlite.resourcesDirectory, 'staging', `${retainedStageId}.part`),
      ),
    ).toEqual(badBytes);
    expect(dedup.resolve(second.resource.id).status).toBe('ready');
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_objects'),
      ),
    ).toEqual({ count: 1 });
  } finally {
    store.close();
  }
});

test('refuses an unsafe stage replacement before accepting a dedup resource', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const repository = new SqliteResourceRepository(store);
    const first = accepted(
      createResourceOperations(repository, objects, authority()).importManaged(
        command(source, 'unsafe-original'),
      ),
    );
    const stagedIds: string[] = [];
    const dedup = createResourceOperations(
      repository,
      recordingObjects(objects, stagedIds, () => {
        const stageId = stagedIds[0];
        if (!stageId) throw new Error('Expected a dedup stage');
        const path = join(
          sqlite.resourcesDirectory,
          'staging',
          `${stageId}.part`,
        );
        rmSync(path);
        mkdirSync(path);
      }),
      authority(),
    );
    expect(dedup.importManaged(command(source, 'unsafe-stage'))).toMatchObject({
      status: 'retryable',
    });
    expect(stagedIds).toHaveLength(1);
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resources'),
      ),
    ).toEqual({ count: 1 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_import_intents'),
      ),
    ).toEqual({ count: 1 });
    expect(dedup.resolve(first.resource.id).status).toBe('ready');
  } finally {
    store.close();
  }
});

test('recovers a staged import and a published import across process restarts', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
  const actor = authority();
  let store = new SqliteStore(sqlite.databasePath);
  try {
    const interrupted = createResourceOperations(
      new SqliteResourceRepository(store),
      failingObjects(objects, 'stage'),
      actor,
    );
    expect(
      interrupted.importManaged(command(source, 'stage-stop')),
    ).toMatchObject({ status: 'retryable' });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resources'),
      ),
    ).toEqual({ count: 0 });
    expect(
      store.read((session) =>
        session.get('SELECT hash FROM resource_import_intents'),
      ),
    ).toEqual({ hash: null });
    const orphanStage = readdirSync(join(sqlite.resourcesDirectory, 'staging'));
    expect(orphanStage).toHaveLength(1);
    store.close();
    store = new SqliteStore(sqlite.databasePath);
    const resumed = createResourceOperations(
      new SqliteResourceRepository(store),
      objects,
      actor,
    );
    rmSync(source);
    expect(resumed.importManaged(command(source, 'stage-stop'))).toMatchObject({
      status: 'retryable',
    });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resources'),
      ),
    ).toEqual({ count: 0 });
    // An unbound intent has no accepted byte identity. The retry stages the
    // current source while interrupted stages remain as orphans.
    writeFileSync(source, 'Source changed before binding.');
    const first = accepted(
      resumed.importManaged(command(source, 'stage-stop')),
    );
    expect(first.resource.sha256).toBe(
      createHash('sha256')
        .update('Source changed before binding.')
        .digest('hex'),
    );
    expect(resumed.resolve(first.resource.id).status).toBe('ready');
    // The unbound abandoned stage remains; the successfully published stage retires.
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual(
      orphanStage,
    );

    writeFileSync(source, 'A second immutable original.');
    const publishedThenInterrupted = createResourceOperations(
      new SqliteResourceRepository(store),
      failingObjects(objects, 'publish'),
      actor,
    );
    expect(
      publishedThenInterrupted.importManaged(command(source, 'publish-stop')),
    ).toMatchObject({ status: 'retryable' });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resources'),
      ),
    ).toEqual({ count: 1 });
    const intent = store.read((session) =>
      session.get(
        'SELECT stage_id, hash, byte_length FROM resource_import_intents',
      ),
    );
    expect(intent).toMatchObject({
      hash: createHash('sha256')
        .update('A second immutable original.')
        .digest('hex'),
      byte_length: Buffer.byteLength('A second immutable original.'),
    });
    if (
      typeof intent !== 'object' ||
      intent === null ||
      !('stage_id' in intent) ||
      typeof intent.stage_id !== 'string'
    )
      throw new Error('Expected the published stage ID');
    const publishedStage = join(
      sqlite.resourcesDirectory,
      'staging',
      `${intent.stage_id}.part`,
    );
    expect(existsSync(publishedStage)).toBe(true);
    store.close();
    store = new SqliteStore(sqlite.databasePath);
    rmSync(source);
    const afterRestart = createResourceOperations(
      new SqliteResourceRepository(store),
      objects,
      actor,
    );
    const second = accepted(
      afterRestart.importManaged(command(source, 'publish-stop')),
    );
    expect(second.resource.sha256).not.toBe(first.resource.sha256);
    expect(afterRestart.resolve(second.resource.id).status).toBe('ready');
    expect(existsSync(publishedStage)).toBe(false);
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual(
      orphanStage,
    );
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_import_intents'),
      ),
    ).toEqual({ count: 0 });
  } finally {
    store.close();
  }
});

for (const state of ['staged', 'published'] as const) {
  test(`recovers a pre-revision-command ${state} import without its source`, ({
    sqlite,
  }) => {
    // This row has the schema-11 command fingerprint, independently of the
    // current import operation. No migration changes an intent's identity.
    new SqliteStore(sqlite.databasePath).close();
    const sourcePath = join(sqlite.root, 'legacy-source.txt');
    writeFileSync(sourcePath, bytes);
    const legacyCommand = {
      kind: 'import-managed',
      sourcePath,
      originalName: 'legacy-source.txt',
      mediaType: 'text/plain',
      idempotencyKey: `legacy-${state}`,
    } as const;
    const legacyFingerprint = createHash('sha256')
      .update(JSON.stringify(legacyCommand))
      .digest('hex');
    const resourceId = allocateResourceId(randomUUID);
    const stageId = allocateStageId(randomUUID);
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const staged = objects.stage(sourcePath, stageId);
    if (state === 'published')
      objects.publish(stageId, staged.sha256, staged.byteLength);
    const raw = sqlite.open();
    raw
      .prepare(
        `INSERT INTO resource_import_intents
         (actor,idempotency_key,fingerprint,resource_id,stage_id,hash,
          byte_length,original_name,media_type,created_at,
          actor_identity,authorship_kind,external_session_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        localOwner.id,
        legacyCommand.idempotencyKey,
        legacyFingerprint,
        resourceId,
        stageId,
        staged.sha256,
        staged.byteLength,
        legacyCommand.originalName,
        legacyCommand.mediaType,
        '2026-09-23T10:00:00.000Z',
        localOwner.id,
        'human',
        null,
      );
    raw.close();
    rmSync(sourcePath);

    const store = new SqliteStore(sqlite.databasePath);
    try {
      const command = { ...legacyCommand, expectedRevision: 0 };
      let checks = 0;
      const revoked: Authorization = {
        allows: (_actor, access) =>
          access.operation !== 'resource:import' || ++checks === 1,
      };
      const denied = createApplicationService(localOwner, revoked, {
        resources: createLocalResourceOperations(
          store,
          sqlite.resourcesDirectory,
          localOwner,
          revoked,
        ),
      });
      expect(() => denied.resources?.importManaged(command)).toThrow(
        'Operation is not authorized',
      );
      expect(checks).toBe(2);
      expect(
        store.read((session) =>
          session.get('SELECT fingerprint,hash FROM resource_import_intents'),
        ),
      ).toEqual({ fingerprint: legacyFingerprint, hash: staged.sha256 });

      const app = createApplicationService(
        localOwner,
        localOwnerAuthorization,
        {
          resources: createLocalResourceOperations(
            store,
            sqlite.resourcesDirectory,
            localOwner,
            localOwnerAuthorization,
          ),
        },
      );
      const imported = app.resources?.importManaged(command);
      if (imported?.status !== 'imported')
        throw new Error(
          `Legacy import did not recover: ${String(imported?.status)}`,
        );
      expect(imported.resource.id).toBe(resourceId);
      expect(imported.resource.sha256).toBe(staged.sha256);
      expect(app.resources?.resolve(resourceId).status).toBe('ready');
      expect(app.resources?.importManaged(command)).toEqual({
        ...imported,
        status: 'replayed',
      });
      expect(
        app.resources?.importManaged({
          ...command,
          originalName: 'changed.txt',
        }),
      ).toMatchObject({ status: 'invalid' });
      expect(
        store.read((session) => ({
          receipt: session.get('SELECT fingerprint FROM resource_receipts'),
          intents: session.get(
            'SELECT count(*) AS count FROM resource_import_intents',
          ),
          resources: session.get('SELECT count(*) AS count FROM resources'),
          revisions: session.get(
            'SELECT count(*) AS count FROM resource_revisions',
          ),
          outbox: session.get('SELECT count(*) AS count FROM resource_outbox'),
        })),
      ).toEqual({
        receipt: { fingerprint: legacyFingerprint },
        intents: { count: 0 },
        resources: { count: 1 },
        revisions: { count: 1 },
        outbox: { count: 1 },
      });
    } finally {
      store.close();
    }
  });
}

test('a bound intent never restages changed source when its object and stage are missing', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const beforePublish: ManagedObjects = {
      isAbsoluteSourcePath: (path) => objects.isAbsoluteSourcePath(path),
      stage: (path, stageId) => objects.stage(path, stageId),
      verifyStage: (stageId, hash, length) =>
        objects.verifyStage(stageId, hash, length),
      publish() {
        throw new Error('Simulated interruption before publication');
      },
      verify: (hash, length) => objects.verify(hash, length),
      verifyDurable: (hash, length) => objects.verifyDurable(hash, length),
      retirePublishedStage(stageId, hash, length) {
        objects.retirePublishedStage(stageId, hash, length);
      },
      open: (hash, length) => objects.open(hash, length),
    };
    const repository = new SqliteResourceRepository(store);
    expect(
      createResourceOperations(
        repository,
        beforePublish,
        authority(),
      ).importManaged(command(source, 'bound-stage-lost')),
    ).toMatchObject({ status: 'retryable' });
    const bound = store.read((session) =>
      session.get(
        'SELECT stage_id, hash, byte_length FROM resource_import_intents',
      ),
    );
    expect(bound).toMatchObject({
      hash: createHash('sha256').update(bytes).digest('hex'),
      byte_length: bytes.length,
    });
    if (
      typeof bound !== 'object' ||
      bound === null ||
      !('stage_id' in bound) ||
      typeof bound.stage_id !== 'string'
    )
      throw new Error('Expected a bound stage ID');
    rmSync(
      join(sqlite.resourcesDirectory, 'staging', `${bound.stage_id}.part`),
    );
    writeFileSync(source, 'Source changed after binding.');
    let stageCalls = 0;
    const noRestage: ManagedObjects = {
      isAbsoluteSourcePath: (path) => objects.isAbsoluteSourcePath(path),
      stage(path, stageId) {
        stageCalls += 1;
        return objects.stage(path, stageId);
      },
      verifyStage: (stageId, hash, length) =>
        objects.verifyStage(stageId, hash, length),
      publish: (stageId, hash, length) =>
        objects.publish(stageId, hash, length),
      verify: (hash, length) => objects.verify(hash, length),
      verifyDurable: (hash, length) => objects.verifyDurable(hash, length),
      retirePublishedStage(stageId, hash, length) {
        objects.retirePublishedStage(stageId, hash, length);
      },
      open: (hash, length) => objects.open(hash, length),
    };
    expect(
      createResourceOperations(
        repository,
        noRestage,
        authority(),
      ).importManaged(command(source, 'bound-stage-lost')),
    ).toMatchObject({ status: 'retryable' });
    expect(stageCalls).toBe(0);
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual([]);
    const corruptStage = join(
      sqlite.resourcesDirectory,
      'staging',
      `${bound.stage_id}.part`,
    );
    const unknownBytes = Buffer.alloc(bytes.length, 0);
    writeFileSync(corruptStage, unknownBytes);
    expect(
      createResourceOperations(
        repository,
        noRestage,
        authority(),
      ).importManaged(command(source, 'bound-stage-lost')),
    ).toMatchObject({ status: 'retryable' });
    expect(stageCalls).toBe(0);
    expect(readFileSync(corruptStage)).toEqual(unknownBytes);
    expect(
      store.read((session) =>
        session.get(
          'SELECT stage_id, hash, byte_length FROM resource_import_intents',
        ),
      ),
    ).toEqual(bound);
    for (const table of [
      'resources',
      'resource_revisions',
      'resource_receipts',
      'resource_outbox',
    ])
      expect(
        store.read((session) =>
          session.get(`SELECT count(*) AS count FROM ${table}`),
        ),
      ).toEqual({ count: 0 });
  } finally {
    store.close();
  }
});

test('failed intent admission leaves no stage or accepted write and retries cleanly', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const blocker = sqlite.open();
    blocker.exec(`CREATE TRIGGER reject_resource_intent BEFORE INSERT ON resource_import_intents
      BEGIN SELECT RAISE(ABORT, 'simulated intent failure'); END`);
    blocker.close();
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    expect(
      operations.importManaged(command(source, 'intent-stop')),
    ).toMatchObject({
      status: 'retryable',
    });
    for (const table of [
      'resource_import_intents',
      'resource_objects',
      'resources',
      'resource_revisions',
      'resource_receipts',
      'resource_outbox',
    ])
      expect(
        store.read((session) =>
          session.get(`SELECT count(*) AS count FROM ${table}`),
        ),
      ).toEqual({ count: 0 });
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual([]);
    const repair = sqlite.open();
    repair.exec('DROP TRIGGER reject_resource_intent');
    repair.close();
    const imported = accepted(
      operations.importManaged(command(source, 'intent-stop')),
    );
    expect(operations.resolve(imported.resource.id).status).toBe('ready');
  } finally {
    store.close();
  }
});

test('rejects a relative import source before creating an intent and allows a valid retry key', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    expect(
      operations.importManaged(
        command('relative/source.txt', 'relative-source'),
      ),
    ).toMatchObject({ status: 'invalid' });
    for (const table of [
      'resource_import_intents',
      'resource_objects',
      'resources',
      'resource_revisions',
      'resource_receipts',
      'resource_outbox',
    ])
      expect(
        store.read((session) =>
          session.get(`SELECT count(*) AS count FROM ${table}`),
        ),
      ).toEqual({ count: 0 });
    expect(readdirSync(join(sqlite.resourcesDirectory, 'staging'))).toEqual([]);
    const imported = accepted(
      operations.importManaged(command(source, 'relative-source')),
    );
    expect(operations.resolve(imported.resource.id).status).toBe('ready');
  } finally {
    store.close();
  }
});

test('a failed acceptance transaction leaves a bound intent and retries without its source', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const blocker = sqlite.open();
    blocker.exec(`CREATE TRIGGER reject_resource_acceptance BEFORE INSERT ON resource_revisions
      BEGIN SELECT RAISE(ABORT, 'simulated acceptance failure'); END`);
    blocker.close();
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    expect(operations.importManaged(command(source, 'db-stop'))).toMatchObject({
      status: 'retryable',
    });
    for (const table of [
      'resources',
      'resource_revisions',
      'resource_change_sets',
      'resource_receipts',
      'resource_outbox',
    ])
      expect(
        store.read((session) =>
          session.get(`SELECT count(*) AS count FROM ${table}`),
        ),
      ).toEqual({ count: 0 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_import_intents'),
      ),
    ).toEqual({ count: 1 });
    const repair = sqlite.open();
    repair.exec('DROP TRIGGER reject_resource_acceptance');
    repair.close();
    rmSync(source);
    const result = accepted(
      operations.importManaged(command(source, 'db-stop')),
    );
    expect(operations.resolve(result.resource.id).status).toBe('ready');
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resource_import_intents'),
      ),
    ).toEqual({ count: 0 });
  } finally {
    store.close();
  }
});

test('a corrupt preexisting digest object is never replaced or accepted', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const directory = join(
      sqlite.resourcesDirectory,
      'objects',
      digest.slice(0, 2),
    );
    mkdirSync(directory);
    const destination = join(directory, digest);
    const badBytes = Buffer.alloc(bytes.length, 0);
    writeFileSync(destination, badBytes);
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      objects,
      authority(),
    );
    expect(
      operations.importManaged(command(source, 'preexisting-corrupt')),
    ).toMatchObject({
      status: 'retryable',
    });
    expect(readFileSync(destination)).toEqual(badBytes);
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS count FROM resources'),
      ),
    ).toEqual({ count: 0 });
    expect(
      store.read((session) =>
        session.get('SELECT hash, byte_length FROM resource_import_intents'),
      ),
    ).toEqual({ hash: digest, byte_length: bytes.length });
    rmSync(destination);
    rmSync(source);
    const recovered = accepted(
      operations.importManaged(command(source, 'preexisting-corrupt')),
    );
    expect(operations.resolve(recovered.resource.id).status).toBe('ready');
  } finally {
    store.close();
  }
});

test('parallel equal-byte imports publish one object without replacing it', async ({
  sqlite,
}) => {
  // Migrate once before opening two independent SQLite connections in workers.
  new SqliteStore(sqlite.databasePath).close();
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const workerCode = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { createHash, randomUUID } = require('node:crypto');
    (async () => {
      const [{ SqliteStore }, { createResourceOperations }, infrastructure] = await Promise.all([
        import(workerData.sqliteModule),
        import(workerData.resourcesModule),
        import(workerData.infrastructureModule),
      ]);
      const store = new SqliteStore(workerData.databasePath);
      const real = new infrastructure.ManagedObjectStore(workerData.resourcesDirectory);
      const counter = new Int32Array(workerData.barrier);
      let firstVerify = true;
      let publication = null;
      const objects = {
        isAbsoluteSourcePath: (source) => real.isAbsoluteSourcePath(source),
        stage: (source, stage) => real.stage(source, stage),
        verifyStage: (stage, hash, length) => real.verifyStage(stage, hash, length),
        publish(stage, hash, length) {
          publication = real.publish(stage, hash, length);
          return publication;
        },
        verify(hash, length) {
          if (firstVerify) {
            firstVerify = false;
            Atomics.add(counter, 0, 1);
            Atomics.notify(counter, 0);
            if (Atomics.load(counter, 0) === 1) Atomics.wait(counter, 0, 1, 10000);
            if (Atomics.load(counter, 0) !== 2) throw new Error('Import barrier timed out');
            return 'missing';
          }
          return real.verify(hash, length);
        },
        verifyDurable: (hash, length) => real.verifyDurable(hash, length),
        retirePublishedStage: (stage, hash, length) => real.retirePublishedStage(stage, hash, length),
        open: (hash, length) => real.open(hash, length),
      };
      const operations = createResourceOperations(
        new infrastructure.SqliteResourceRepository(store),
        objects,
        {
          actor: 'parallel-user',
          authorship: { kind: 'human', identity: 'parallel-user', externalSessionId: null },
          now: () => '2026-09-23T10:00:00.000Z',
          uuid: randomUUID,
          fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
        },
      );
      parentPort.postMessage({ kind: 'ready' });
      await new Promise((resolve) => parentPort.once('message', resolve));
      const result = operations.importManaged({
        kind: 'import-managed',
        expectedRevision: 0,
        sourcePath: workerData.source,
        originalName: 'reference.txt',
        mediaType: 'text/plain',
        idempotencyKey: workerData.key,
      });
      store.close();
      parentPort.postMessage({ kind: 'result', result, publication });
    })().catch((error) => parentPort.postMessage({ kind: 'error', reason: String(error) }));
  `;
  const common = {
    source,
    barrier,
    databasePath: sqlite.databasePath,
    resourcesDirectory: sqlite.resourcesDirectory,
    sqliteModule: pathToFileURL(
      resolve('src/service/infrastructure/sqlite-store.ts'),
    ).href,
    resourcesModule: pathToFileURL(
      resolve('src/service/modules/resources/index.ts'),
    ).href,
    infrastructureModule: pathToFileURL(
      resolve('src/service/modules/resources/infrastructure/index.ts'),
    ).href,
  };
  const workers = ['parallel-a', 'parallel-b'].map(
    (key) =>
      new Worker(workerCode, {
        eval: true,
        execArgv: ['--experimental-transform-types'],
        workerData: { ...common, key },
      }),
  );
  let ready = 0;
  try {
    const outcomes = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<{ result: ResourceWrite; publication: string }>(
            (done, fail) => {
              let receivedResult = false;
              worker.on('message', (message: unknown) => {
                if (
                  typeof message !== 'object' ||
                  message === null ||
                  !('kind' in message)
                ) {
                  fail(new Error('Invalid worker message'));
                  return;
                }
                if (message.kind === 'ready') {
                  ready += 1;
                  if (ready === workers.length)
                    for (const peer of workers) peer.postMessage('start');
                } else if (message.kind === 'error') {
                  fail(
                    new Error(
                      String(
                        'reason' in message ? message.reason : 'Worker failed',
                      ),
                    ),
                  );
                } else if (message.kind === 'result') {
                  receivedResult = true;
                  if (
                    !('result' in message) ||
                    !('publication' in message) ||
                    typeof message.publication !== 'string'
                  ) {
                    fail(
                      new Error(
                        `Import worker returned before publication: ${JSON.stringify(message)}`,
                      ),
                    );
                    return;
                  }
                  done({
                    result: message.result as ResourceWrite,
                    publication: message.publication,
                  });
                }
              });
              worker.once('error', fail);
              worker.once('exit', (code) => {
                if (!receivedResult)
                  fail(
                    new Error(
                      `Import worker exited ${String(code)} before a result`,
                    ),
                  );
              });
            },
          ),
      ),
    );
    const results = outcomes.map((outcome) => accepted(outcome.result));
    expect(results[0]?.resource.id).not.toBe(results[1]?.resource.id);
    expect(results[0]?.resource.sha256).toBe(results[1]?.resource.sha256);
    expect(outcomes.map((outcome) => outcome.publication).sort()).toEqual([
      'deduplicated',
      'published',
    ]);
    const store = new SqliteStore(sqlite.databasePath);
    try {
      expect(
        store.read((session) =>
          session.get('SELECT count(*) AS count FROM resource_objects'),
        ),
      ).toEqual({ count: 1 });
      expect(
        store.read((session) =>
          session.get('SELECT count(*) AS count FROM resources'),
        ),
      ).toEqual({ count: 2 });
    } finally {
      store.close();
    }
  } finally {
    const counter = new Int32Array(barrier);
    Atomics.store(counter, 0, -1);
    Atomics.notify(counter, 0, workers.length);
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}, 20000);

test('keeps metadata when an object disappears or is changed', ({ sqlite }) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    const result = accepted(
      operations.importManaged(command(source, 'read-state')),
    );
    const objectPath = join(
      sqlite.resourcesDirectory,
      'objects',
      result.resource.sha256.slice(0, 2),
      result.resource.sha256,
    );
    writeFileSync(objectPath, Buffer.alloc(bytes.length, 0));
    expect(operations.resolve(result.resource.id)).toEqual({
      status: 'corrupt-object',
      resource: result.resource,
    });
    expect(operations.open(result.resource.id)).toEqual({
      status: 'corrupt-object',
      resource: result.resource,
    });
    rmSync(objectPath);
    expect(operations.resolve(result.resource.id)).toEqual({
      status: 'missing-object',
      resource: result.resource,
    });
    expect(operations.open(result.resource.id)).toEqual({
      status: 'missing-object',
      resource: result.resource,
    });
    expect(operations.read(result.resource.id)).toEqual({
      status: 'ready',
      resource: result.resource,
    });
  } finally {
    store.close();
  }
});

test('opens verified bytes by resource ID after restart with bounded reads', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  let store = new SqliteStore(sqlite.databasePath);
  try {
    const objects = new ManagedObjectStore(sqlite.resourcesDirectory);
    const actor = authority();
    const imported = accepted(
      createResourceOperations(
        new SqliteResourceRepository(store),
        objects,
        actor,
      ).importManaged(command(source, 'open-original')),
    );
    store.close();
    rmSync(source);
    store = new SqliteStore(sqlite.databasePath);
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      objects,
      actor,
    );
    const opened = operations.open(imported.resource.id);
    expect(opened.status).toBe('ready');
    if (opened.status !== 'ready')
      throw new Error('Expected a verified reader');
    expect(opened.resource).toEqual(imported.resource);
    try {
      expect(() => opened.reader.read(1024 * 1024 + 1)).toThrow();
      expect(() => opened.reader.read(0)).toThrow();
      const chunks: Uint8Array[] = [];
      for (
        let chunk = opened.reader.read(7);
        chunk !== null;
        chunk = opened.reader.read(7)
      ) {
        expect(chunk.length).toBeLessThanOrEqual(7);
        chunks.push(chunk);
      }
      expect(Buffer.concat(chunks)).toEqual(bytes);
      expect(opened.reader.read(7)).toBeNull();
    } finally {
      opened.reader.close();
    }
    expect(() => opened.reader.read(1)).toThrow('closed');
    opened.reader.close();
    expect(operations.open('00000000-0000-4000-8000-000000000000')).toEqual({
      status: 'missing-resource',
    });
  } finally {
    store.close();
  }
});

test('rejects a replaced digest directory that escapes the managed root', ({
  sqlite,
}) => {
  const source = join(sqlite.root, 'source.txt');
  writeFileSync(source, bytes);
  const store = new SqliteStore(sqlite.databasePath);
  let link: string | undefined;
  let parked: string | undefined;
  try {
    const operations = createResourceOperations(
      new SqliteResourceRepository(store),
      new ManagedObjectStore(sqlite.resourcesDirectory),
      authority(),
    );
    const result = accepted(
      operations.importManaged(command(source, 'escape')),
    );
    const shard = result.resource.sha256.slice(0, 2);
    link = join(sqlite.resourcesDirectory, 'objects', shard);
    parked = join(sqlite.resourcesDirectory, 'objects', `${shard}-parked`);
    const outside = join(sqlite.root, 'outside-managed-root');
    mkdirSync(outside);
    writeFileSync(join(outside, result.resource.sha256), bytes);
    renameSync(link, parked);
    symlinkSync(
      outside,
      link,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(operations.resolve(result.resource.id)).toMatchObject({
      status: 'corrupt-object',
    });
    expect(operations.open(result.resource.id)).toMatchObject({
      status: 'corrupt-object',
    });
    expect(readFileSync(join(outside, result.resource.sha256))).toEqual(bytes);
  } finally {
    if (link && existsSync(link)) {
      if (process.platform === 'win32') rmSync(link);
      else unlinkSync(link);
    }
    if (link && parked && existsSync(parked)) renameSync(parked, link);
    store.close();
  }
});
