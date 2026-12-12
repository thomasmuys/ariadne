import { describe, expect, it } from 'vitest';
import { createResourceMeter, descendants } from './meter.ts';
import type { ProcessInfo } from './process-list.ts';

const p = (pid: number, ppid: number, memoryKb = 1024, cpuMs = 0) => ({
  pid,
  ppid,
  memoryKb,
  cpuMs,
});

describe('descendants', () => {
  it('finds children and grandchildren, never the root or a loop', () => {
    const list = [p(1, 0), p(10, 1), p(11, 10), p(12, 11), p(20, 2), p(30, 30)];
    expect(
      descendants(list, 1)
        .map((each) => each.pid)
        .sort(),
    ).toEqual([10, 11, 12]);
    const looped = [p(5, 6), p(6, 5)];
    expect(descendants(looped, 5).map((each) => each.pid)).toEqual([6]);
  });
});

describe('the resource meter', () => {
  it('works out CPU between readings as a share of the computer', async () => {
    let at = 0;
    let ownMicros = 0;
    let programs: ProcessInfo[] = [p(10, 1, 2048, 1000)];
    const meter = createResourceMeter({
      pid: 1,
      cores: 4,
      now: () => at,
      own: () => ({ rssBytes: 300 * 1024 * 1024, cpuMicros: ownMicros }),
      list: () => Promise.resolve({ processes: programs, own: [] }),
    });
    const first = await meter.read();
    expect(first.host).toEqual({ memoryMb: 300, cpuPercent: null });
    expect(first.programs).toEqual({ count: 1, memoryMb: 2, cpuPercent: null });

    // One second: the host used 400 ms of one core, 10 % of four cores.
    at = 1000;
    ownMicros = 400_000;
    // The program used 200 ms more, a new one 200 ms since it started.
    programs = [p(10, 1, 2048, 1200), p(11, 10, 1024, 200)];
    const second = await meter.read();
    expect(second.host.cpuPercent).toBe(10);
    expect(second.programs).toEqual({ count: 2, memoryMb: 3, cpuPercent: 10 });
  });

  it('leaves out the reading’s own processes, and starts over after a long gap', async () => {
    let at = 0;
    let cpu = 0;
    const meter = createResourceMeter({
      pid: 1,
      cores: 1,
      now: () => at,
      own: () => ({ rssBytes: 0, cpuMicros: cpu }),
      list: () =>
        Promise.resolve({
          processes: [p(10, 1), p(20, 1), p(21, 20)],
          own: [20],
        }),
    });
    expect((await meter.read()).programs?.count).toBe(1);
    at = 60_000;
    cpu = 30_000_000;
    // A minute later: no share over a minute nobody watched.
    expect((await meter.read()).host.cpuPercent).toBeNull();
    at = 62_000;
    cpu = 31_000_000;
    expect((await meter.read()).host.cpuPercent).toBe(50);
  });

  it('says nothing of programs where the list fails or is missing', async () => {
    const failing = createResourceMeter({
      list: () => Promise.reject(new Error('no')),
    });
    expect((await failing.read()).programs).toBeNull();
    const none = createResourceMeter({ list: undefined });
    const read = await none.read();
    expect(read.programs).toBeNull();
    expect(read.host.memoryMb).toBeGreaterThan(0);
  });
});
