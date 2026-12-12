import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginTrial,
  parseTrial,
  readTrial,
  recallRollback,
  rememberRollback,
  TrialGuard,
  trialKind,
  watchTrial,
  writeTrial,
  type Trial,
  type WatchdogSystem,
} from './update-rollback.ts';

const base: Trial = {
  from: '0.1.89',
  to: '0.1.92',
  installer: 'C:\\good\\Ariadne-Setup-0.1.89.exe',
  startedAt: 1_000_000,
  state: 'installing',
};

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-trial-'));
  file = join(dir, 'update-trial.json');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('parseTrial', () => {
  it('reads a record and drops what does not belong', () => {
    expect(parseTrial({ ...base, pid: 42, extra: 1 })).toEqual({
      ...base,
      pid: 42,
    });
    expect(parseTrial({ ...base, pid: -1 })).toEqual(base);
  });

  it('refuses records that are not ours', () => {
    expect(parseTrial(null)).toBeUndefined();
    expect(parseTrial({ ...base, state: 'odd' })).toBeUndefined();
    expect(parseTrial({ ...base, to: '' })).toBeUndefined();
    expect(parseTrial({ ...base, startedAt: 'now' })).toBeUndefined();
    expect(
      parseTrial({ ...base, installer: 'x'.repeat(5000) }),
    ).toBeUndefined();
  });

  it('reads nothing from a broken or huge file', () => {
    writeFileSync(file, '{');
    expect(readTrial(file)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ ...base, pad: 'x'.repeat(10_000) }));
    expect(readTrial(file)).toBeUndefined();
  });
});

describe('beginTrial', () => {
  const begin = (version: string, now = base.startedAt + 1000) =>
    beginTrial({ file, version, pid: 77, now });

  it('finds nothing without a record', () => {
    expect(begin('0.1.92')).toEqual({ kind: 'none' });
  });

  it('puts the new build on trial and records its process', () => {
    writeTrial(file, base);
    const start = begin('0.1.92');
    expect(start.kind).toBe('trial');
    expect(readTrial(file)).toEqual({
      ...base,
      state: 'started',
      pid: 77,
      aliveAt: base.startedAt + 1000,
    });
  });

  it('tells the old build that it came back, once', () => {
    writeTrial(file, { ...base, state: 'rolled-back', reason: 'it crashed' });
    expect(begin('0.1.89')).toEqual({
      kind: 'rolled-back',
      trial: { ...base, state: 'rolled-back', reason: 'it crashed' },
    });
    expect(existsSync(file)).toBe(false);
    expect(begin('0.1.89')).toEqual({ kind: 'none' });
  });

  it('counts a bad record as a rollback when the old build is back first', () => {
    writeTrial(file, { ...base, state: 'bad', reason: 'it crashed' });
    expect(begin('0.1.89').kind).toBe('rolled-back');
  });

  it('calls off an update whose installer never ran', () => {
    // The old build restarted after the installer failed to start.
    writeTrial(file, base);
    expect(begin('0.1.89')).toEqual({ kind: 'none' });
    expect(existsSync(file)).toBe(false);
  });

  it('leaves a failed build started again to the watchdog', () => {
    writeTrial(file, { ...base, state: 'bad' });
    expect(begin('0.1.92')).toEqual({ kind: 'none' });
    expect(readTrial(file)?.state).toBe('bad');
  });

  it('drops a record from long ago', () => {
    writeTrial(file, base);
    expect(begin('0.1.92', base.startedAt + 25 * 60 * 60_000)).toEqual({
      kind: 'none',
    });
    expect(existsSync(file)).toBe(false);
  });
});

describe('trialKind', () => {
  const now = base.startedAt + 1000;

  it('says what a record means to the build that starts', () => {
    expect(trialKind(base, '0.1.92', now)).toBe('trial');
    expect(trialKind({ ...base, state: 'paused' }, '0.1.92', now)).toBe(
      'trial',
    );
    expect(trialKind({ ...base, state: 'bad' }, '0.1.92', now)).toBe('failed');
    expect(trialKind({ ...base, state: 'rolled-back' }, '0.1.89', now)).toBe(
      'rolled-back',
    );
    expect(trialKind(base, '0.1.89', now)).toBe('over');
    expect(trialKind(base, '0.1.92', base.startedAt + 25 * 60 * 60_000)).toBe(
      'over',
    );
  });

  it('keeps an update begun in the tray through the trial', () => {
    writeTrial(file, { ...base, inTray: true });
    expect(readTrial(file)?.inTray).toBe(true);
    beginTrial({ file, version: '0.1.92', pid: 77, now });
    expect(readTrial(file)?.inTray).toBe(true);
    expect(parseTrial({ ...base, inTray: 'yes' })?.inTray).toBeUndefined();
  });
});

/** A fake system whose clock moves with each sleep. */
function system(initial: Trial | undefined) {
  let record = initial;
  let clock = base.startedAt;
  const running = new Set<number>();
  const fake = {
    read: () => record,
    write: vi.fn((trial: Trial) => {
      record = trial;
    }),
    now: () => clock,
    sleep: vi.fn(async (ms: number) => {
      clock += ms;
      fake.tick(clock);
    }),
    alive: (pid: number) => running.has(pid),
    install: vi.fn(async () => true),
    tick: (() => undefined) as (now: number) => void,
    set: (next: Trial | undefined) => {
      record = next;
    },
    get: () => record,
    running,
  } satisfies WatchdogSystem & Record<string, unknown>;
  return fake;
}

describe('watchTrial', () => {
  it('stops once the new build removes the record', async () => {
    const fake = system(base);
    fake.tick = (now) => {
      if (now >= base.startedAt + 3000) fake.set(undefined);
    };
    expect(await watchTrial(fake)).toBe('done');
    expect(fake.install).not.toHaveBeenCalled();
  });

  it('rolls back at once when the new build reports a failure', async () => {
    const fake = system({
      ...base,
      state: 'bad',
      reason: 'its window crashed',
    });
    expect(await watchTrial(fake)).toBe('rolled-back');
    expect(fake.install).toHaveBeenCalledWith(base.installer);
    expect(fake.get()).toMatchObject({
      state: 'rolled-back',
      reason: 'its window crashed',
    });
  });

  it('rolls back when the new build never proves itself', async () => {
    const fake = system(base);
    expect(await watchTrial(fake, { installTimeoutMs: 60_000 })).toBe(
      'rolled-back',
    );
    expect(fake.get()).toMatchObject({ reason: 'it did not start in time' });
  });

  it('rolls back when the new build closed, after a grace period', async () => {
    const fake = system({ ...base, state: 'started', pid: 5 });
    const result = await watchTrial(fake, { goneMs: 10_000 });
    expect(result).toBe('rolled-back');
    expect(fake.get()).toMatchObject({
      reason: 'it closed before it was ready',
    });
    expect(fake.sleep).toHaveBeenCalledTimes(10);
  });

  it('waits for a build that restarted itself', async () => {
    const fake = system({ ...base, state: 'started', pid: 5 });
    fake.tick = (now) => {
      const elapsed = now - base.startedAt;
      // The first process is gone; a new one takes over, then proves itself.
      if (elapsed === 5000) {
        fake.running.add(6);
        fake.set({ ...base, state: 'started', pid: 6 });
      }
      if (elapsed === 20_000) fake.set(undefined);
    };
    expect(await watchTrial(fake, { goneMs: 10_000 })).toBe('done');
    expect(fake.install).not.toHaveBeenCalled();
  });

  it('waits for a paused build until it starts again', async () => {
    const fake = system({ ...base, state: 'paused' });
    fake.tick = (now) => {
      if (now - base.startedAt === 30 * 60_000) fake.set(undefined);
    };
    expect(await watchTrial(fake, { pollMs: 60_000 })).toBe('done');
    expect(fake.install).not.toHaveBeenCalled();
  });

  it('gives the installer longer than a started build', async () => {
    const fake = system(base);
    fake.tick = (now) => {
      if (now - base.startedAt === 60_000) {
        fake.set({ ...base, state: 'started', aliveAt: now, pid: 9 });
        fake.running.add(9);
      }
    };
    await watchTrial(fake, {
      installTimeoutMs: 120_000,
      timeoutMs: 30_000,
      pollMs: 1000,
    });
    expect(fake.now() - base.startedAt).toBe(91_000);
  });

  it('counts from the last heartbeat', async () => {
    const fake = system({ ...base, state: 'started', aliveAt: base.startedAt });
    fake.tick = (now) => {
      if (now - base.startedAt === 20_000) {
        fake.set({ ...base, state: 'started', aliveAt: now });
      }
    };
    await watchTrial(fake, { timeoutMs: 30_000 });
    expect(fake.now() - base.startedAt).toBe(51_000);
  });

  it('says so when the installer fails', async () => {
    const fake = system({ ...base, state: 'bad' });
    fake.install.mockResolvedValueOnce(false);
    expect(await watchTrial(fake)).toBe('rollback-failed');
    expect(fake.get()?.state).toBe('rollback-failed');
  });

  it('leaves the record gone once the build that came back read it', async () => {
    const fake = system({ ...base, state: 'bad' });
    fake.install.mockImplementationOnce(async () => {
      fake.set(undefined);
      return true;
    });
    expect(await watchTrial(fake)).toBe('rolled-back');
    expect(fake.get()).toBeUndefined();
  });

  it('writes why before installing, for the build that comes back', async () => {
    const fake = system(base);
    fake.install.mockImplementationOnce(async () => {
      expect(fake.get()).toMatchObject({
        state: 'bad',
        reason: 'it did not start in time',
      });
      return true;
    });
    await watchTrial(fake, { installTimeoutMs: 1000 });
    expect(fake.install).toHaveBeenCalledOnce();
  });
});

describe('TrialGuard', () => {
  const guard = (deadlineMs?: number, problem?: string) => {
    const started = { ...base, state: 'started' as const, pid: 77 };
    writeTrial(file, started);
    const onGood = vi.fn();
    const onBad = vi.fn();
    const trial = new TrialGuard({
      file,
      trial: started,
      onGood,
      onBad,
      ...(deadlineMs ? { deadlineMs } : {}),
      lastProblem: () => problem,
    });
    return { trial, onGood, onBad };
  };

  it('is good once the window loaded and a host answers', () => {
    vi.useFakeTimers();
    const { trial, onGood, onBad } = guard();
    trial.host('own');
    expect(onGood).not.toHaveBeenCalled();
    trial.windowReady();
    expect(onGood).toHaveBeenCalledOnce();
    expect(existsSync(file)).toBe(false);
    // Nothing later turns it bad.
    trial.fail('late');
    vi.runAllTimers();
    expect(onBad).not.toHaveBeenCalled();
  });

  it('reports a failure for the watchdog', () => {
    vi.useFakeTimers();
    const { trial, onGood, onBad } = guard();
    trial.fail('its window stopped (crashed)');
    expect(onBad).toHaveBeenCalledWith('its window stopped (crashed)');
    expect(readTrial(file)).toMatchObject({
      state: 'bad',
      reason: 'its window stopped (crashed)',
    });
    trial.windowReady();
    trial.host('own');
    expect(onGood).not.toHaveBeenCalled();
  });

  it('fails at the deadline, with the host problem when known', () => {
    vi.useFakeTimers();
    const { trial, onBad } = guard(1000, 'The host exited with code 1');
    trial.windowReady();
    vi.advanceTimersByTime(1000);
    expect(onBad).toHaveBeenCalledWith(
      'it could not reach its background service (The host exited with code 1)',
    );
  });

  it('waits for an older host without a deadline, and stays alive for the watchdog', () => {
    vi.useFakeTimers();
    let clock = base.startedAt;
    const started = { ...base, state: 'started' as const, pid: 77 };
    writeTrial(file, started);
    const onGood = vi.fn();
    const onBad = vi.fn();
    const trial = new TrialGuard({
      file,
      trial: started,
      onGood,
      onBad,
      deadlineMs: 1000,
      now: () => clock,
    });
    trial.windowReady();
    trial.host('older');
    expect(onGood).not.toHaveBeenCalled();
    clock += 120_000;
    vi.advanceTimersByTime(120_000);
    expect(onBad).not.toHaveBeenCalled();
    expect(readTrial(file)?.aliveAt).toBe(clock);
    // The older host is done; this build's own must now start in time.
    trial.host('none');
    vi.advanceTimersByTime(1000);
    expect(onBad).toHaveBeenCalledWith('it did not start in time');
  });

  it('passes once its own host answers after the older one', () => {
    vi.useFakeTimers();
    const { trial, onGood } = guard(1000);
    trial.windowReady();
    trial.host('older');
    trial.host('own');
    expect(onGood).toHaveBeenCalledOnce();
  });

  it('pauses when the user quits, so the watchdog waits', () => {
    vi.useFakeTimers();
    const { trial, onBad } = guard(1000);
    trial.pause();
    vi.advanceTimersByTime(5000);
    expect(onBad).not.toHaveBeenCalled();
    const record = readTrial(file);
    expect(record?.state).toBe('paused');
    expect(record?.pid).toBeUndefined();
  });

  it('does not write over a record the watchdog already finished', () => {
    vi.useFakeTimers();
    const { trial } = guard();
    writeTrial(file, { ...base, to: '0.1.95', state: 'rolled-back' });
    trial.fail('late');
    expect(readTrial(file)?.to).toBe('0.1.95');
  });
});

describe.skipIf(process.platform === 'win32')('rollback-watchdog', () => {
  it('runs the good installer when the new build failed', async () => {
    const ran = join(dir, 'installer-ran');
    const installer = join(dir, 'installer.sh');
    writeFileSync(
      installer,
      `#!/bin/sh\necho "$@ run-as-node=$ELECTRON_RUN_AS_NODE" > "${ran}"\n`,
    );
    chmodSync(installer, 0o755);
    writeTrial(file, {
      ...base,
      installer,
      startedAt: Date.now(),
      state: 'bad',
      reason: 'its window stopped (crashed)',
    });
    const child = spawn(
      process.execPath,
      [join(import.meta.dirname, 'rollback-watchdog.ts'), file],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'ignore',
      },
    );
    child.on('error', () => undefined);
    const code = await new Promise((resolve) => child.once('exit', resolve));
    expect(code).toBe(0);
    expect(readFileSync(ran, 'utf8').trim()).toBe(
      '--updated /S --force-run run-as-node=',
    );
    expect(readTrial(file)).toMatchObject({
      state: 'rolled-back',
      reason: 'its window stopped (crashed)',
    });
  });
});

describe('remembered rollbacks', () => {
  const isOlder = (a: string, b: string) =>
    Number(a.split('.')[2]) < Number(b.split('.')[2]);

  it('keeps saying why until a build as new as the failed one runs', () => {
    const remembered = join(dir, 'rolled-back.json');
    rememberRollback(remembered, { version: '0.1.92', reason: 'it crashed' });
    expect(recallRollback(remembered, isOlder, '0.1.89')).toEqual({
      version: '0.1.92',
      reason: 'it crashed',
    });
    expect(recallRollback(remembered, isOlder, '0.1.92')).toBeUndefined();
    expect(existsSync(remembered)).toBe(false);
  });
});
