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

  it('keeps one shell for Windows readings, one reading at a time', async () => {
    // Answers each line it is sent with two processes and the end mark,
    // counting the readings in the CPU column.
    const script = `
      let n = 0;
      process.stdin.on('data', (chunk) => {
        for (const line of chunk.toString().split('\\n')) {
          if (!line.trim()) continue;
          n += 1;
          process.stdout.write('1 0 2048 ' + n * 10000 + '\\r\\n2 1 1024 0\\r\\n');
          setTimeout(() => process.stdout.write('${DONE}\\r\\n'), 20);
        }
      });`;
    const list = windowsLister(
      { command: process.execPath, args: ['-e', script] },
      50,
    );
    const [first, second] = await Promise.all([list(), list()]);
    expect(first).toEqual([
      { pid: 1, ppid: 0, memoryKb: 2, cpuMs: 1 },
      { pid: 2, ppid: 1, memoryKb: 1, cpuMs: 0 },
    ]);
    // The same shell answered the second reading.
    expect(second[0]?.cpuMs).toBe(2);
    expect(WINDOWS_READ).toContain(DONE);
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
        const list = await processLister('linux')!();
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
