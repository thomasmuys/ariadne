import { Worker } from 'node:worker_threads';
import {
  backgroundJobSchema,
  jobFailure,
  parseWorkerReply,
} from './background-contract.ts';
import type {
  BackgroundJob,
  JobHandle,
  JobResult,
  JobErrorCode,
} from './background-contract.ts';
export type {
  BackgroundJob,
  JobHandle,
  JobResult,
} from './background-contract.ts';
interface Pending {
  readonly id: number;
  readonly job: BackgroundJob;
  readonly flag: Int32Array;
  readonly resolve: (result: JobResult) => void;
}
/** One serial worker, at most eight waiting jobs. Lost work is never replayed. */
export class BackgroundService {
  private worker: Worker | undefined;
  private active: Pending | undefined;
  private readonly waiting: Pending[] = [];
  private sequence = 0;
  private closing = false;
  private shutdownPromise: Promise<void> | undefined;
  private stopped: (() => void) | undefined;
  private retiring: Promise<void> = Promise.resolve();
  constructor(
    private readonly entry: string | URL,
    private readonly databasePath?: string,
    private readonly resourcesRoot?: string,
  ) {}

  submit(input: unknown): JobHandle {
    const rejected = (code: JobErrorCode): JobHandle => ({
      result: Promise.resolve(jobFailure(code)),
      cancel() {},
    });
    if (this.closing) return rejected('shutting-down');
    const parsed = backgroundJobSchema.safeParse(input);
    if (!parsed.success) return rejected('invalid-job');
    const job = parsed.data;
    if (this.waiting.length >= 8) return rejected('queue-full');
    let pending: Pending;
    const result = new Promise<JobResult>((resolve) => {
      pending = {
        id: ++this.sequence,
        job,
        flag: new Int32Array(new SharedArrayBuffer(4)),
        resolve,
      };
      this.waiting.push(pending);
    });
    this.pump();
    return {
      result,
      cancel: () => {
        Atomics.store(pending.flag, 0, 1);
        const index = this.waiting.indexOf(pending);
        if (index !== -1) {
          this.waiting.splice(index, 1);
          pending.resolve(jobFailure('cancelled'));
        }
      },
    };
  }

  private pump(): void {
    if (this.closing || this.active || !this.waiting.length) return;
    if (!this.worker) {
      try {
        const worker = new Worker(this.entry, {
          workerData: {
            databasePath: this.databasePath,
            resourcesRoot: this.resourcesRoot,
          },
        });
        this.worker = worker;
        worker.on('message', (message: unknown) => {
          if (this.worker !== worker) return;
          const active = this.active;
          const result = active
            ? parseWorkerReply(message, active.id, active.job.kind)
            : undefined;
          if (!active || !result) {
            this.fail(worker);
            return;
          }
          active.resolve(result);
          this.active = undefined;
          if (this.closing) worker.postMessage({ kind: 'shutdown' });
          else this.pump();
        });
        worker.on('error', () => {
          this.fail(worker);
        });
        worker.on('exit', () => {
          this.fail(worker);
        });
      } catch {
        this.fail(undefined);
        return;
      }
    }
    this.active = this.waiting.shift();
    if (this.active) {
      try {
        this.worker.postMessage({
          kind: 'run',
          id: this.active.id,
          job: this.active.job,
          cancellation: this.active.flag.buffer,
        });
      } catch {
        this.fail(this.worker);
      }
    }
  }

  private fail(worker: Worker | undefined): void {
    if (worker !== this.worker) return;
    this.worker = undefined;
    this.active?.resolve(jobFailure('worker-failed'));
    this.active = undefined;
    for (const item of this.waiting.splice(0))
      item.resolve(jobFailure('worker-failed'));
    const stopped = this.stopped;
    if (worker)
      this.retiring = Promise.all([this.retiring, worker.terminate()]).then(
        () => {
          stopped?.();
        },
      );
    else this.stopped?.();
  }

  /** Stop admission, cancel pending/CPU work, allow synchronous DB work to close.
   * A deadline requests termination; it never claims rollback or success. */
  shutdown(deadlineMs = 5_000): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closing = true;
    for (const item of this.waiting.splice(0))
      item.resolve(jobFailure('shutting-down'));
    if (this.active) Atomics.store(this.active.flag, 0, 1);
    this.shutdownPromise = new Promise<void>((resolve) => {
      if (!this.worker) {
        void this.retiring.then(resolve);
        return;
      }
      const worker = this.worker;
      const timer = setTimeout(() => {
        void worker.terminate();
      }, deadlineMs);
      this.stopped = () => {
        clearTimeout(timer);
        resolve();
      };
      if (!this.active) worker.postMessage({ kind: 'shutdown' });
    });
    return this.shutdownPromise;
  }
}
