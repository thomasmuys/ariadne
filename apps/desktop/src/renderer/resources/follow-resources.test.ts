import { resourcePartName } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { cpuText, memoryText, summaryText } from './follow-resources.ts';

describe('memory and CPU words', () => {
  it('writes memory in MB, and GB from 1,000 MB', () => {
    expect(memoryText(640.4)).toBe('640 MB');
    expect(memoryText(999)).toBe('999 MB');
    expect(memoryText(1228.8)).toBe('1.2 GB');
  });

  it('writes CPU with a decimal only under 1%', () => {
    expect(cpuText(null)).toBe('…');
    expect(cpuText(0)).toBe('0%');
    expect(cpuText(0.36)).toBe('0.4%');
    expect(cpuText(12.6)).toBe('13%');
  });

  it('marks the total as the app’s only while the background service is away', () => {
    const use = { lines: [], memoryMb: 640, cpuPercent: 2 };
    expect(summaryText({ ...use, host: 'connected' })).toBe(
      'Memory 640 MB · CPU 2%',
    );
    expect(summaryText({ ...use, host: 'not connected' })).toBe(
      'Memory 640 MB · CPU 2% (app only)',
    );
  });

  it('names web pages and programs with their count', () => {
    expect(
      resourcePartName({
        id: 'programs',
        memoryMb: 1,
        cpuPercent: 0,
        count: 2,
      }),
    ).toBe('Agent runs and tools (2)');
    expect(
      resourcePartName({
        id: 'programs',
        memoryMb: 0,
        cpuPercent: 0,
        count: 0,
      }),
    ).toBe('Agent runs and tools');
    expect(
      resourcePartName({
        id: 'graphics',
        memoryMb: 1,
        cpuPercent: 0,
        count: 1,
      }),
    ).toBe('Graphics');
  });
});
