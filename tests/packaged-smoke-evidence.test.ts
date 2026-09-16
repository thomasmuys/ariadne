import { ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { DesktopInspector } from '../tooling/desktop-inspector.ts';
import { inspectInstalledWindow } from '../tooling/windows-installed-window.ts';

it('retains the original runtime mismatch, failure capture, trace and log even when cleanup fails', async () => {
  const evidence = await mkdtemp(join(tmpdir(), 'ariadne-smoke-evidence-'));
  const child = new ChildProcess();
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const desktop = Object.create(DesktopInspector.prototype) as DesktopInspector;
  Object.defineProperty(desktop, 'process', { value: child });
  const initialize = vi
    .spyOn(desktop, 'initializeApplication')
    .mockResolvedValue(undefined);
  vi.spyOn(desktop, 'renderer').mockImplementation((expression) =>
    Promise.resolve(
      expression.includes('getShellInfo')
        ? { apiVersion: 1, platform: 'desktop' }
        : expression.includes('h1')
          ? 'Workspace'
          : {},
    ),
  );
  vi.spyOn(desktop, 'evaluate').mockImplementation((expression) =>
    Promise.resolve(
      expression.includes('capturePage')
        ? png.toString('base64')
        : expression.includes('getVersion')
          ? { version: '9.9.9' }
          : expression.includes('getAllWindows()[0]')
            ? {
                present: true,
                id: 1,
                destroyed: false,
                visible: true,
                loading: false,
                crashed: false,
              }
            : true,
    ),
  );
  const close = vi
    .spyOn(desktop, 'close')
    .mockRejectedValue(new Error('cleanup failed'));
  vi.spyOn(DesktopInspector, 'launch').mockImplementation(
    (_executable, _entry, _profile, logs) => {
      logs.push('owned launch diagnostics');
      return Promise.resolve(desktop);
    },
  );
  try {
    await expect(
      inspectInstalledWindow({
        executable: 'test.exe',
        profile: 'profile',
        cwd: evidence,
        version: '0.0.0',
        evidence,
        label: 'negative',
        smoke: true,
      }),
    ).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [
        expect.objectContaining({ actual: '9.9.9', expected: '0.0.0' }),
        expect.objectContaining({ message: 'cleanup failed' }),
      ],
    });
    expect(initialize).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(await readFile(join(evidence, 'negative-failure.png'))).toEqual(png);
    expect(await readFile(join(evidence, 'negative.log'), 'utf8')).toBe(
      'owned launch diagnostics',
    );
    const trace = await readFile(join(evidence, 'negative-trace.json'), 'utf8');
    expect(trace).toContain('failure-capture');
    expect(trace).toContain('"status": "captured"');
    expect(trace).not.toContain('"stage": "smoke-passed"');
  } finally {
    vi.restoreAllMocks();
    await rm(evidence, { recursive: true, force: true });
  }
});

it('retains launch failure diagnostics when no renderer exists to capture', async () => {
  const evidence = await mkdtemp(join(tmpdir(), 'ariadne-smoke-evidence-'));
  vi.spyOn(DesktopInspector, 'launch').mockImplementation(
    (_executable, _entry, _profile, logs) => {
      logs.push('spawn failed');
      return Promise.reject(new Error('Executable missing'));
    },
  );
  try {
    await expect(
      inspectInstalledWindow({
        executable: 'missing.exe',
        profile: 'profile',
        cwd: evidence,
        version: '0.0.0',
        evidence,
        label: 'launch',
      }),
    ).rejects.toThrow('Executable missing');
    expect(await readFile(join(evidence, 'launch.log'), 'utf8')).toBe(
      'spawn failed',
    );
    expect(
      await readFile(join(evidence, 'launch-trace.json'), 'utf8'),
    ).toContain('Executable missing');
  } finally {
    vi.restoreAllMocks();
    await rm(evidence, { recursive: true, force: true });
  }
});
