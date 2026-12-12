// Electron's process metrics, put into the parts a user knows (#1088).
import {
  RESOURCE_PARTS,
  type ResourceLine,
  type ResourcePartId,
  type ResourceUse,
} from './channels.ts';

/** What `app.getAppMetrics()` gives for one process that is read here. */
export interface ProcessMetric {
  pid: number;
  /** Electron's kind: `Browser` (main), `Tab`, `GPU`, `Utility`… */
  type: string;
  memoryKb: number;
  /** Percent of one core since the last reading; null when that was long ago. */
  cpuPercent: number | null;
}

/** The host's answer to `resources.now`. */
export interface HostUse {
  host: { memoryMb: number; cpuPercent: number | null };
  programs: {
    memoryMb: number;
    cpuPercent: number | null;
    count: number;
  } | null;
}

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * The app's processes as parts: the app's own windows, other pages (web
 * tabs, artifacts, embeds), graphics, and the app itself (main and its
 * helpers); then the host's two parts when it answered. CPU becomes a
 * share of the whole computer.
 */
export function resourceUse(
  metrics: readonly ProcessMetric[],
  windowPids: ReadonlySet<number>,
  cores: number,
  host: HostUse | undefined,
): ResourceUse {
  const sums = new Map<ResourcePartId, ResourceLine>();
  const add = (
    id: ResourcePartId,
    memoryMb: number,
    cpuPercent: number | null,
    count = 1,
  ) => {
    const line = sums.get(id) ?? { id, memoryMb: 0, cpuPercent: 0, count: 0 };
    line.memoryMb += memoryMb;
    line.cpuPercent =
      line.cpuPercent === null || cpuPercent === null
        ? null
        : line.cpuPercent + cpuPercent;
    line.count = (line.count ?? 0) + count;
    sums.set(id, line);
  };
  for (const metric of metrics) {
    const id: ResourcePartId =
      metric.type === 'Tab'
        ? windowPids.has(metric.pid)
          ? 'windows'
          : 'web'
        : metric.type === 'GPU'
          ? 'graphics'
          : 'app';
    add(
      id,
      metric.memoryKb / 1024,
      metric.cpuPercent === null
        ? null
        : metric.cpuPercent / Math.max(1, cores),
    );
  }
  if (host) {
    add('host', host.host.memoryMb, host.host.cpuPercent);
    if (host.programs)
      add(
        'programs',
        host.programs.memoryMb,
        host.programs.cpuPercent,
        host.programs.count,
      );
  }
  const lines = [...sums.values()]
    .map((line) => ({
      ...line,
      memoryMb: round(line.memoryMb),
      cpuPercent: line.cpuPercent === null ? null : round(line.cpuPercent),
    }))
    .sort((a, b) => order(a.id) - order(b.id));
  const cpu = lines.every((line) => line.cpuPercent !== null)
    ? round(lines.reduce((sum, line) => sum + (line.cpuPercent ?? 0), 0))
    : null;
  return {
    lines,
    memoryMb: round(lines.reduce((sum, line) => sum + line.memoryMb, 0)),
    cpuPercent: cpu,
    host: host ? 'connected' : 'not connected',
  };
}

const order = (id: ResourcePartId) => RESOURCE_PARTS.indexOf(id);
