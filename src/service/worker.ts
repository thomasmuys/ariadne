import { createHash } from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import { jobFailure } from './background-contract.ts';
import type { BackgroundJob, JobResult } from './background-contract.ts';
import { runNativeProbe } from './infrastructure/native-probe.ts';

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
      port.close();
      return;
    }
    const flag = new Int32Array(message.cancellation);
    let result: JobResult;
    try {
      if (Atomics.load(flag, 0)) result = jobFailure('cancelled');
      else if (message.job.kind === 'native-probe') {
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
