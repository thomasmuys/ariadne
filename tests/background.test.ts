import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BackgroundService } from '../src/service/index.ts';

const entry = pathToFileURL(resolve('src/service/worker.ts'));
const small = { kind: 'checksum', text: 'example', rounds: 1 } as const;
const large = { ...small, rounds: 10_000_000 };

describe('real background worker', () => {
  it('runs serial jobs off-thread and bounds admission and payloads', async () => {
    const service = new BackgroundService(entry);
    try {
      const active = service.submit(large);
      const waiting = Array.from({ length: 8 }, () => service.submit(small));
      expect(await service.submit(small).result).toMatchObject({
        ok: false,
        error: { code: 'queue-full' },
      });
      waiting[3]?.cancel();
      expect(await waiting[3]?.result).toMatchObject({
        error: { code: 'cancelled' },
      });
      active.cancel();
      expect(await active.result).toMatchObject({
        error: { code: 'cancelled' },
      });
      for (const [index, handle] of waiting.entries()) {
        if (index !== 3)
          expect(await handle.result).toEqual({
            ok: true,
            value: createHash('sha256').update('example').digest('hex'),
          });
      }
      expect(
        await service.submit({ ...small, rounds: NaN }).result,
      ).toMatchObject({ error: { code: 'invalid-job' } });
      expect(
        await service.submit({ ...small, text: 'x'.repeat(1_048_577) }).result,
      ).toMatchObject({ error: { code: 'invalid-job' } });
    } finally {
      await service.shutdown();
    }
  });

  it('cancels an executing CPU loop without waiting for its message queue', async () => {
    const service = new BackgroundService(entry);
    try {
      // Readiness round-trip ensures cancellation targets a running worker.
      await service.submit(small).result;
      const job = service.submit(large);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const started = performance.now();
      job.cancel();
      expect(await job.result).toMatchObject({ error: { code: 'cancelled' } });
      expect(performance.now() - started).toBeLessThan(2_000);
      expect((await service.submit(small).result).ok).toBe(true);
    } finally {
      await service.shutdown();
    }
  });

  it('returns sanitized operation errors and retains worker availability', async () => {
    const service = new BackgroundService(entry);
    try {
      const directory = await mkdtemp(
        resolve(tmpdir(), 'AriadneWorkerFailure-'),
      );
      const result = await service.submit({
        kind: 'native-probe',
        options: { phase: 'reopen', directory, migrationsDirectory: directory },
      }).result;
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'operation-failed' },
      });
      expect(JSON.stringify(result)).not.toContain(directory);
      expect((await service.submit(small).result).ok).toBe(true);
    } finally {
      await service.shutdown();
    }
  });

  it.each(['process.exit(7)', 'throw new Error("private detail")'])(
    'settles lost active and queued jobs, then recovers without replay: %s',
    async (failure) => {
      const directory = await mkdtemp(resolve(tmpdir(), 'AriadneWorkerCrash-'));
      const file = resolve(directory, 'worker.mjs');
      await writeFile(
        file,
        `import { parentPort } from 'node:worker_threads'; parentPort.once('message', () => { ${failure}; });`,
      );
      const service = new BackgroundService(file);
      try {
        const active = service.submit(small);
        const waiting = service.submit(small);
        for (const handle of [active, waiting])
          expect(await handle.result).toMatchObject({
            error: { code: 'worker-failed' },
          });
        await writeFile(file, `import ${JSON.stringify(entry.href)};`);
        expect((await service.submit(small).result).ok).toBe(true);
      } finally {
        await service.shutdown();
      }
    },
  );

  it('shuts down idempotently, cancels active CPU work, rejects queued/new work', async () => {
    const service = new BackgroundService(entry);
    await service.submit(small).result;
    const active = service.submit(large);
    const queued = service.submit(small);
    const closing = service.shutdown();
    expect(service.shutdown()).toBe(closing);
    expect(await queued.result).toMatchObject({
      error: { code: 'shutting-down' },
    });
    expect(await active.result).toMatchObject({ error: { code: 'cancelled' } });
    await closing;
    expect(await service.submit(small).result).toMatchObject({
      error: { code: 'shutting-down' },
    });
  });

  it('bounds shutdown for an uncooperative worker and reports uncertainty', async () => {
    const directory = await mkdtemp(resolve(tmpdir(), 'AriadneWorkerStuck-'));
    const file = resolve(directory, 'worker.mjs');
    await writeFile(
      file,
      `import { parentPort } from 'node:worker_threads'; parentPort.on('message', () => { while (true) {} });`,
    );
    const service = new BackgroundService(file);
    const job = service.submit(small);
    await service.shutdown(100);
    expect(await job.result).toMatchObject({
      error: { code: 'worker-failed' },
    });
  });
});
