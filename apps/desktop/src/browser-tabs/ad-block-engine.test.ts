import { describe, expect, it, vi } from 'vitest';
import {
  AdBlockEngine,
  CHECK_EVERY_MS,
  REFRESH_AFTER_MS,
  RETRY_AFTER_MS,
  type EngineDeps,
} from './ad-block-engine.ts';
import { buildEngine } from './ad-block-lists.ts';

const NOW = Date.parse('2026-12-11T08:00:00Z');
const bytes = buildEngine({ lists: ['||ads.example^'], resources: '' });
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function setUp(overrides: Partial<EngineDeps> = {}) {
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  const loaded: unknown[] = [];
  const writeFile = vi.fn(() => Promise.resolve());
  const download = vi.fn(() =>
    Promise.resolve({ lists: ['||ads.example^'], resources: '' }),
  );
  const deps: EngineDeps = {
    readFile: () => Promise.resolve(undefined),
    writeFile,
    download,
    build: () => Promise.resolve(bytes),
    now: () => NOW,
    later(run, ms) {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => (timer.cancelled = true);
    },
    onLoaded: (result) => loaded.push(result),
    ...overrides,
  };
  return {
    engine: new AdBlockEngine(deps),
    download,
    writeFile,
    timers,
    loaded,
  };
}

describe('AdBlockEngine', () => {
  it('reads a recent file and downloads nothing', async () => {
    const { engine, download, timers, loaded } = setUp({
      readFile: () => Promise.resolve({ bytes, savedAt: NOW - 1000 }),
    });
    engine.start();
    await flush();
    expect(engine.engine).toBeDefined();
    expect(download).not.toHaveBeenCalled();
    expect(loaded).toEqual([{ at: new Date(NOW - 1000) }]);
    expect(timers.map(({ ms }) => ms)).toEqual([CHECK_EVERY_MS]);
  });

  it('downloads the lists when there is no file, and keeps them', async () => {
    const { engine, writeFile, loaded } = setUp();
    engine.start();
    expect(engine.engine).toBeUndefined();
    await flush();
    expect(engine.engine).toBeDefined();
    expect(writeFile).toHaveBeenCalledWith(bytes);
    expect(loaded).toEqual([{ at: new Date(NOW) }]);
  });

  it('uses an old file while new lists download', async () => {
    let finish: (texts: { lists: string[]; resources: string }) => void = () =>
      undefined;
    const { engine } = setUp({
      readFile: () =>
        Promise.resolve({ bytes, savedAt: NOW - REFRESH_AFTER_MS }),
      download: () => new Promise((resolve) => (finish = resolve)),
    });
    engine.start();
    await flush();
    const old = engine.engine;
    expect(old).toBeDefined();
    finish({ lists: ['||ads.example^'], resources: '' });
    await flush();
    expect(engine.engine).not.toBe(old);
  });

  it('downloads again when the file is unreadable', async () => {
    const { engine, download } = setUp({
      readFile: () =>
        Promise.resolve({ bytes: new Uint8Array([9]), savedAt: NOW }),
    });
    engine.start();
    await flush();
    expect(download).toHaveBeenCalledOnce();
    expect(engine.engine).toBeDefined();
  });

  it('says why a download failed and tries again later', async () => {
    const failing = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ lists: ['||ads.example^'], resources: '' });
    const { engine, timers, loaded } = setUp({ download: failing });
    engine.start();
    await flush();
    expect(loaded).toEqual([{ error: 'offline' }]);
    expect(timers.map(({ ms }) => ms)).toEqual([RETRY_AFTER_MS]);
    timers[0]!.run();
    await flush();
    expect(engine.engine).toBeDefined();
    expect(timers.map(({ ms }) => ms)).toEqual([
      RETRY_AFTER_MS,
      CHECK_EVERY_MS,
    ]);
  });

  it('drops the engine on stop, and a download that ends after it', async () => {
    let finish: (texts: { lists: string[]; resources: string }) => void = () =>
      undefined;
    const { engine, timers } = setUp({
      download: () => new Promise((resolve) => (finish = resolve)),
    });
    engine.start();
    await flush();
    engine.stop();
    finish({ lists: ['||ads.example^'], resources: '' });
    await flush();
    expect(engine.engine).toBeUndefined();
    expect(timers).toEqual([]);
  });

  it('downloads again on a restart when the lists could not be kept', async () => {
    const { engine, download } = setUp({
      writeFile: () => Promise.reject(new Error('Disk full')),
    });
    engine.start();
    await flush();
    expect(download).toHaveBeenCalledOnce();
    engine.stop();
    engine.start();
    await flush();
    expect(download).toHaveBeenCalledTimes(2);
    expect(engine.engine).toBeDefined();
  });

  it('starts once however often it is asked', async () => {
    const { engine, download } = setUp();
    engine.start();
    engine.start();
    await flush();
    expect(download).toHaveBeenCalledOnce();
  });
});
