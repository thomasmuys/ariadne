import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { expect } from 'vitest';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
} from '../src/service/application.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import {
  createNoteOperations,
  documentFromPlainText,
} from '../src/service/modules/content/index.ts';
import { SqliteNoteRepository } from '../src/service/modules/content/infrastructure/index.ts';
import type { NoteWrite } from '../src/service/modules/content/index.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const workerCode = `
  const { parentPort, workerData } = require('node:worker_threads');
  const { createHash, randomUUID } = require('node:crypto');
  (async () => {
    const [{ SqliteStore }, content, infrastructure, application] = await Promise.all([
      import(workerData.sqliteModule),
      import(workerData.contentModule),
      import(workerData.infrastructureModule),
      import(workerData.applicationModule),
    ]);
    const store = new SqliteStore(workerData.databasePath);
    try {
      const notes = content.createNoteOperations(
        new infrastructure.SqliteNoteRepository(store),
        {
          actor: application.localOwner.id,
          authorship: { kind: 'human', identity: application.localOwner.id, externalSessionId: null },
          now: () => '2026-09-23T12:00:00.000Z',
          uuid: randomUUID,
          fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
        },
      );
      const app = application.createApplicationService(
        application.localOwner,
        application.localOwnerAuthorization,
        { notes },
      );
      const observed = app.notes.read(workerData.itemId);
      if (observed.status !== 'ready' || observed.note.revision !== 1)
        throw new Error('Competing writer did not read revision 1');
      const ready = new Int32Array(workerData.barrier);
      Atomics.add(ready, 0, 1);
      Atomics.notify(ready, 0);
      if (Atomics.load(ready, 0) === 1) Atomics.wait(ready, 0, 1, 10000);
      if (Atomics.load(ready, 0) !== 2)
        throw new Error('Competing writers did not reach the barrier');
      const command = {
        kind: 'save',
        itemId: workerData.itemId,
        expectedRevision: observed.note.revision,
        idempotencyKey: workerData.key,
        title: workerData.title,
        editor: content.documentFromPlainText(workerData.title),
      };
      let result = app.notes.execute(command);
      for (let attempt = 0; result.status === 'retryable' && attempt < 10; attempt++) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
        result = app.notes.execute(command);
      }
      parentPort.postMessage({ kind: 'result', result });
    } finally {
      store.close();
    }
  })().catch((error) => parentPort.postMessage({ kind: 'error', reason: String(error) }));
`;

test('two connected application writers preserve the winner and return the loser a historical conflict', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const notes = createNoteOperations(new SqliteNoteRepository(store), {
    actor: localOwner.id,
    authorship: {
      kind: 'human',
      identity: localOwner.id,
      externalSessionId: null,
    },
    now: () => '2026-09-23T12:00:00.000Z',
    uuid: randomUUID,
    fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
  });
  const app = createApplicationService(localOwner, localOwnerAuthorization, {
    notes,
  });
  const created = app.notes?.execute({
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: 'race-create',
    title: 'Original human work',
    editor: documentFromPlainText('Original human work'),
  });
  if (created?.status !== 'saved')
    throw new Error('Could not create race note');
  const itemId = created.note.itemId;
  store.close();

  const barrier = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const common = {
    databasePath: sqlite.databasePath,
    itemId,
    barrier,
    sqliteModule: pathToFileURL(
      resolve('src/service/infrastructure/sqlite-store.ts'),
    ).href,
    contentModule: pathToFileURL(
      resolve('src/service/modules/content/index.ts'),
    ).href,
    infrastructureModule: pathToFileURL(
      resolve('src/service/modules/content/infrastructure/index.ts'),
    ).href,
    applicationModule: pathToFileURL(resolve('src/service/application.ts'))
      .href,
  };
  const workers = ['Writer A', 'Writer B'].map(
    (title, index) =>
      new Worker(workerCode, {
        eval: true,
        execArgv: ['--experimental-transform-types'],
        workerData: { ...common, title, key: `race-save-${String(index)}` },
      }),
  );
  try {
    const outcomes = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<NoteWrite>((done, fail) => {
            worker.once('error', fail);
            worker.once('message', (message: unknown) => {
              if (
                typeof message !== 'object' ||
                message === null ||
                !('kind' in message)
              ) {
                fail(new Error('Invalid writer result'));
                return;
              }
              if (message.kind === 'error') {
                fail(
                  new Error(
                    String(
                      'reason' in message ? message.reason : 'Writer failed',
                    ),
                  ),
                );
                return;
              }
              if (message.kind !== 'result' || !('result' in message)) {
                fail(new Error('Invalid writer result'));
                return;
              }
              done(message.result as NoteWrite);
            });
            worker.once('exit', (code) => {
              if (code !== 0)
                fail(new Error(`Writer exited with ${String(code)}`));
            });
          }),
      ),
    );
    const winner = outcomes.find((entry) => entry.status === 'saved');
    const loser = outcomes.find((entry) => entry.status === 'conflict');
    if (winner?.status !== 'saved' || loser?.status !== 'conflict')
      throw new Error(
        `Expected one save and one conflict: ${JSON.stringify(outcomes)}`,
      );
    expect(loser.base).toEqual(created.note);
    expect(loser.current).toEqual(winner.note);
    expect(winner.note.revision).toBe(2);

    const reopened = new SqliteStore(sqlite.databasePath);
    try {
      const saved = reopened.read((session) => ({
        heads: session.all(
          'SELECT item_id,current_revision FROM note_heads WHERE item_id=?',
          [itemId],
        ),
        revisions: session.all(
          'SELECT revision,title FROM note_revisions WHERE item_id=? ORDER BY revision',
          [itemId],
        ),
        changes: session.all(
          'SELECT base_revision,accepted_revision FROM note_change_sets WHERE item_id=? ORDER BY accepted_revision',
          [itemId],
        ),
        receipts: session.all(
          'SELECT idempotency_key FROM note_receipts ORDER BY idempotency_key',
        ),
        outbox: session.all(
          'SELECT revision FROM note_outbox WHERE item_id=? ORDER BY revision',
          [itemId],
        ),
      }));
      expect(saved.heads).toEqual([{ item_id: itemId, current_revision: 2 }]);
      expect(saved.revisions).toMatchObject([
        { revision: 1, title: 'Original human work' },
        { revision: 2, title: winner.note.title },
      ]);
      expect(saved.changes).toEqual([
        { base_revision: 0, accepted_revision: 1 },
        { base_revision: 1, accepted_revision: 2 },
      ]);
      expect(saved.receipts).toHaveLength(2);
      expect(saved.outbox).toEqual([{ revision: 1 }, { revision: 2 }]);
    } finally {
      reopened.close();
    }
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}, 20_000);
