import { describe, expect, it } from 'vitest';
import { resourceUse } from '@ariadne/contracts';
import { desktopParts } from './parts.ts';

const metric = (
  pid: number,
  type: string,
  memoryKb: number,
  cpuPercent = 0,
) => ({
  pid,
  type,
  memoryKb,
  cpuPercent,
});

describe('resource use by part', () => {
  const metrics = [
    metric(1, 'Browser', 200 * 1024, 8),
    metric(2, 'GPU', 100 * 1024, 4),
    metric(3, 'Utility', 50 * 1024),
    metric(10, 'Tab', 300 * 1024, 16),
    metric(11, 'Tab', 60 * 1024),
    metric(12, 'Tab', 40 * 1024, 4),
  ];

  it('puts windows, web pages, graphics and the app apart, CPU as a share of the computer', () => {
    const use = resourceUse(desktopParts(metrics, new Set([10]), 4), {
      host: { memoryMb: 280, cpuPercent: 1 },
      programs: { memoryMb: 520, cpuPercent: 3, count: 2 },
    });
    expect(use.lines).toEqual([
      { id: 'windows', memoryMb: 300, cpuPercent: 4, count: 1 },
      { id: 'web', memoryMb: 100, cpuPercent: 1, count: 2 },
      { id: 'host', memoryMb: 280, cpuPercent: 1, count: 1 },
      { id: 'programs', memoryMb: 520, cpuPercent: 3, count: 2 },
      { id: 'graphics', memoryMb: 100, cpuPercent: 1, count: 1 },
      { id: 'app', memoryMb: 250, cpuPercent: 2, count: 2 },
    ]);
    expect(use.memoryMb).toBe(1550);
    expect(use.cpuPercent).toBe(12);
    expect(use.host).toBe('connected');
  });

  it('leaves out the host’s parts without it, and its CPU until it can say', () => {
    const away = resourceUse(desktopParts(metrics, new Set([10]), 4));
    expect(away.lines.map((line) => line.id)).toEqual([
      'windows',
      'web',
      'graphics',
      'app',
    ]);
    expect(away.host).toBe('not connected');
    const first = resourceUse(desktopParts(metrics, new Set([10]), 4), {
      host: { memoryMb: 280, cpuPercent: null },
      programs: null,
    });
    expect(
      first.lines.find((line) => line.id === 'host')?.cpuPercent,
    ).toBeNull();
    expect(first.cpuPercent).toBeNull();
    expect(first.lines.some((line) => line.id === 'programs')).toBe(false);
    // Electron's CPU from a reading long ago says nothing either.
    const stale = resourceUse(
      desktopParts([{ ...metrics[0]!, cpuPercent: null }], new Set(), 4),
    );
    expect(stale.cpuPercent).toBeNull();
  });
});
