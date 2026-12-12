// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResourceUse } from '../../resources/channels.ts';
import { createResourcesTable } from './resources-table.ts';

const reading = (cpu: number | null, host = true): ResourceUse => ({
  lines: [
    { id: 'windows', memoryMb: 310, cpuPercent: cpu },
    { id: 'web', memoryMb: 120.4, cpuPercent: cpu, count: 3 },
    ...(host
      ? [
          { id: 'host' as const, memoryMb: 280, cpuPercent: cpu },
          { id: 'programs' as const, memoryMb: 520, cpuPercent: cpu, count: 2 },
        ]
      : []),
  ],
  memoryMb: host ? 1230.4 : 430.4,
  cpuPercent: cpu === null ? null : cpu * 4,
  host: host ? 'connected' : 'not connected',
});

const cells = (root: HTMLElement) =>
  [...root.querySelectorAll('tbody tr')].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );

describe('Memory and CPU in Diagnostics', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('lists each part and the total, live while shown', async () => {
    const read = vi
      .fn<() => Promise<ResourceUse>>()
      .mockResolvedValueOnce(reading(null))
      .mockResolvedValue(reading(0.4));
    const table = createResourcesTable(read);
    document.body.replaceChildren(table.element);
    expect(read).not.toHaveBeenCalled();
    table.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(cells(table.element)).toEqual([
      ['Windows', '310 MB', '…'],
      ['Web pages (3)', '120 MB', '…'],
      ['Background service', '280 MB', '…'],
      ['Agent runs and tools (2)', '520 MB', '…'],
      ['Total', '1.2 GB', '…'],
    ]);
    const firstRow = table.element.querySelector('tbody tr');
    await vi.advanceTimersByTimeAsync(2000);
    expect(cells(table.element)[0]).toEqual(['Windows', '310 MB', '0.4%']);
    // The same rows, only their numbers changed.
    expect(table.element.querySelector('tbody tr')).toBe(firstRow);
    expect(cells(table.element).at(-1)).toEqual(['Total', '1.2 GB', '2%']);
    table.hide();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('says when the background service is not counted, and when reading fails', async () => {
    const read = vi
      .fn<() => Promise<ResourceUse>>()
      .mockResolvedValueOnce(reading(1, false))
      .mockRejectedValueOnce(new Error('gone'));
    const table = createResourcesTable(read);
    document.body.replaceChildren(table.element);
    table.show();
    await vi.advanceTimersByTimeAsync(0);
    const status = table.element.querySelector('.resources-status')!;
    expect(status.textContent).toContain('not connected');
    expect(cells(table.element)).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(status.textContent).toBe('Could not read memory and CPU: gone');
    // The last numbers stay.
    expect(cells(table.element)).toHaveLength(3);
    table.hide();
  });

  it('waits while the window is hidden, and reads once it shows', async () => {
    let hidden = true;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const read = vi.fn(() => Promise.resolve(reading(1)));
    const table = createResourcesTable(read);
    table.show();
    await vi.advanceTimersByTimeAsync(5000);
    expect(read).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    table.hide();
  });
});
