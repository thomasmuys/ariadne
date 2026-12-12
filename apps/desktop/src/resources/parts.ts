// Electron's process metrics, put into the parts a user knows (#1088).
import type { DesktopLine } from '@ariadne/contracts';

/** What `app.getAppMetrics()` gives for one process that is read here. */
export interface ProcessMetric {
  pid: number;
  /** Electron's kind: `Browser` (main), `Tab`, `GPU`, `Utility`… */
  type: string;
  memoryKb: number;
  /** Percent of one core since the last reading; null when that was long ago. */
  cpuPercent: number | null;
}

/** Group Electron processes and express CPU as a share of the whole computer. */
export function desktopParts(
  metrics: readonly ProcessMetric[],
  windowPids: ReadonlySet<number>,
  cores: number,
): DesktopLine[] {
  const sums = new Map<DesktopLine['id'], DesktopLine>();
  for (const metric of metrics) {
    const id =
      metric.type === 'Tab'
        ? windowPids.has(metric.pid)
          ? 'windows'
          : 'web'
        : metric.type === 'GPU'
          ? 'graphics'
          : 'app';
    const line = sums.get(id) ?? { id, memoryMb: 0, cpuPercent: 0, count: 0 };
    line.memoryMb += metric.memoryKb / 1024;
    line.cpuPercent =
      line.cpuPercent === null || metric.cpuPercent === null
        ? null
        : line.cpuPercent + metric.cpuPercent / Math.max(1, cores);
    line.count++;
    sums.set(id, line);
  }
  return [...sums.values()];
}
