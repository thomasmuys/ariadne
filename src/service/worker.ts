import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { jobFailure } from './background-contract.ts';
import type { BackgroundJob, JobResult } from './background-contract.ts';
import { runNativeProbe } from './infrastructure/native-probe.ts';
import { SqliteStore } from './infrastructure/sqlite-store.ts';
import { createLocalNoteOperations } from './infrastructure/note-composition.ts';

const configuration: unknown = workerData;
const store =
  typeof configuration === 'object' &&
  configuration !== null &&
  'databasePath' in configuration &&
  typeof configuration.databasePath === 'string'
    ? new SqliteStore(configuration.databasePath)
    : undefined;
const notes = store ? createLocalNoteOperations(store) : undefined;
const port = parentPort;
if (!port) throw new Error('The service must run in its owned worker');
port.on(
  'message',
  (
    message:
      | { kind: 'shutdown' }
      | {
          kind: 'run';
          id: number;
          job: BackgroundJob;
          cancellation: SharedArrayBuffer;
        },
  ) => {
    if (message.kind === 'shutdown') {
      store?.close();
      port.close();
      return;
    }
    const flag = new Int32Array(message.cancellation);
    let result: JobResult;
    try {
      if (Atomics.load(flag, 0)) result = jobFailure('cancelled');
      else if (message.job.kind === 'storage-status') {
        if (!store) throw new Error('The primary store is not configured');
        result = { ok: true, value: store.status() };
      } else if (message.job.kind === 'note-command') {
        if (!notes) throw new Error('The note store is not configured');
        result = { ok: true, value: notes.execute(message.job.command) };
      } else if (message.job.kind === 'note-read') {
        if (!notes) throw new Error('The note store is not configured');
        result = { ok: true, value: notes.read(message.job.itemId) };
      } else if (message.job.kind === 'note-list') {
        if (!notes) throw new Error('The note store is not configured');
        result = { ok: true, value: notes.list() };
      } else if (message.job.kind === 'note-notifications') {
        if (!notes) throw new Error('The note store is not configured');
        result = { ok: true, value: notes.notifications(message.job.after) };
      } else if (message.job.kind === 'native-probe') {
        // Native transactions finish and close their connection before cancellation
        // can take effect. Never report a completed write as cancelled.
        result = { ok: true, value: runNativeProbe(message.job.options) };
      } else {
        let digest = message.job.text;
        for (let index = 0; index < message.job.rounds; index++) {
          if (Atomics.load(flag, 0)) break;
          digest = createHash('sha256').update(digest).digest('hex');
        }
        result = Atomics.load(flag, 0)
          ? jobFailure('cancelled')
          : { ok: true, value: digest };
      }
    } catch {
      result = jobFailure('operation-failed');
    }
    port.postMessage({ id: message.id, result });
  },
);
