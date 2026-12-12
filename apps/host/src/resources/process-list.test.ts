import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { descendants } from './meter.ts';
import {
  parseProcStat,
  parsePs,
  parsePsTime,
  parseWindows,
  processLister,
  DONE,
  WINDOWS_READ,
  windowsLister,
} from './process-list.ts';

describe('reading the process list', () => {
  it('reads Linux stat lines, names with spaces and brackets too', () => {
    const fields = Array.from({ length: 50 }, (_, at) => String(at));
    // After the name: state, ppid … utime (11), stime (12) … rss (21).
    fields[1] = '42';
    fields[11] = '150';
    fields[12] = '50';
    fields[21] = '1000';
    const line = `7 (my (odd) name) ${fields.join(' ')}`;
    expect(parseProcStat(7, line)).toEqual({
      pid: 7,
      ppid: 42,
      memoryKb: 4000,
      cpuMs: 2000,
    });
    expect(parseProcStat(7, '7 (gone)')).toBeUndefined();
  });

  it('reads ps lines and its CPU times', () => {
    expect(parsePsTime('0:01.50')).toBe(1500);
    expect(parsePsTime('1:02:03')).toBe(3_723_000);
    expect(parsePsTime('2-00:00:01')).toBe(172_801_000);
    expect(parsePs('  12   1  2048   0:02.00\nnot a line\n')).toEqual([
      { pid: 12, ppid: 1, memoryKb: 2048, cpuMs: 2000 },
    ]);
  });

  it('reads the Windows lines', () => {
    expect(parseWindows('8 4 1048576 20000000\r\n\r\nbad\r\n')).toEqual([
      { pid: 8, ppid: 4, memoryKb: 1024, cpuMs: 2000 },
    ]);
  });

  /** A stand-in for PowerShell: answers each line after `delayMs`. */
  const standIn = (delayMs = 20) => ({
    command: process.execPath,
    args: [
      '-e',
      `let n = 0;
      process.stdin.on('data', (chunk) => {
        for (const line of chunk.toString().split('\\n')) {
          if (!line.trim()) continue;
          n += 1;
          process.stdout.write('1 0 2048 ' + n * 10000 + '\\r\\n2 1 1024 0\\r\\n');
          if (${delayMs} >= 0) setTimeout(() => process.stdout.write('${DONE}\\r\\n'), ${delayMs});
        }
      });`,
    ],
  });

  it('keeps one shell for Windows readings, and shares a reading in flight', async () => {
    const list = windowsLister(standIn(), { idleMs: 50 });
    const [first, same] = await Promise.all([list(), list()]);
    expect(same).toBe(first);
    expect(first.processes).toEqual([
      { pid: 1, ppid: 0, memoryKb: 2, cpuMs: 1 },
      { pid: 2, ppid: 1, memoryKb: 1, cpuMs: 0 },
    ]);
    expect(first.own).toHaveLength(1);
    // The same shell answers the next reading.
    const second = await list();
    expect(second.processes[0]?.cpuMs).toBe(2);
    expect(second.own).toEqual(first.own);
    expect(WINDOWS_READ).toContain(DONE);
  });

  it('gives up on a reading that never ends, and starts a new shell after', async () => {
    const list = windowsLister(standIn(-1), { idleMs: 50, readMs: 300 });
    await expect(list()).rejects.toThrow(/too long/);
    await expect(list()).rejects.toThrow(/too long/);
  });

  it('stops trying for a while when PowerShell can not start', async () => {
    const list = windowsLister(
      { command: '/no/such/powershell', args: [] },
      { idleMs: 50, retryMs: 60_000 },
    );
    await expect(list()).rejects.toThrow(/stopped|start/);
    // Refused before starting another one.
    await expect(list()).rejects.toThrow('PowerShell could not start');
  });

  it('has no lister on a system it can not read', () => {
    expect(processLister('aix')).toBeUndefined();
  });

  it.runIf(process.platform === 'linux')(
    'finds a program this process started, and its child',
    async () => {
      const child = spawn('sh', ['-c', 'sleep 30 & wait'], { stdio: 'ignore' });
      child.on('error', () => {});
      try {
        await new Promise((resolve) => setTimeout(resolve, 200));
        const { processes: list, own } = await processLister('linux')!();
        expect(own).toEqual([]);
        const under = descendants(list, process.pid).map((each) => each.pid);
        expect(under).toContain(child.pid);
        const sleeper = list.find((each) => each.ppid === child.pid);
        expect(under).toContain(sleeper?.pid);
        expect(
          list.find((each) => each.pid === child.pid)?.memoryKb,
        ).toBeGreaterThan(0);
      } finally {
        child.kill('SIGKILL');
      }
    },
  );
});
