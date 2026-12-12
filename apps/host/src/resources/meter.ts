// What the host and the programs it started use right now (#1088). CPU is
// worked out from the CPU time used between two readings, as a share of
// the whole computer.
import type { ResourcePart, RpcResult } from '@ariadne/contracts';
import { availableParallelism } from 'node:os';
import type { ListProcesses, ProcessInfo } from './process-list.ts';

/**
 * A reading this long after the one before starts over: a CPU share over
 * minutes nobody watched says little about now.
 */
const FRESH_MS = 10_000;

type ResourcesNow = RpcResult<'resources.now'>;

/**
 * The processes under `root` (not `root` itself), from a flat list, less
 * those in `skip` and everything under them.
 */
export function descendants(
  list: readonly ProcessInfo[],
  root: number,
  skip: readonly number[] = [],
): ProcessInfo[] {
  const children = new Map<number, ProcessInfo[]>();
  for (const each of list) {
    if (each.pid === each.ppid) continue;
    const siblings = children.get(each.ppid);
    if (siblings) siblings.push(each);
    else children.set(each.ppid, [each]);
  }
  const found: ProcessInfo[] = [];
  const seen = new Set([root, ...skip]);
  const next = [root];
  while (next.length > 0) {
    for (const child of children.get(next.pop()!) ?? []) {
      // A pid reused by a process whose parent is below it can't loop.
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      found.push(child);
      next.push(child.pid);
    }
  }
  return found;
}

const mb = (kb: number) => Math.round((kb / 1024) * 10) / 10;
const percent = (cpuMs: number, wallMs: number, cores: number) =>
  wallMs > 0 ? Math.round((cpuMs / wallMs / cores) * 100 * 10) / 10 : null;

export interface MeterOptions {
  list: ListProcesses | undefined;
  /** The host's process id; the programs are the processes under it. */
  pid?: number;
  cores?: number;
  now?: () => number;
  /** The host's own resident memory in bytes and CPU time in µs. */
  own?: () => { rssBytes: number; cpuMicros: number };
}

/**
 * Reads the host's memory and CPU and its programs'. Each CPU figure covers
 * the time since the reading before, so the first one is null.
 */
export function createResourceMeter({
  list,
  pid = process.pid,
  cores = availableParallelism(),
  now = () => performance.now(),
  own = () => {
    const { user, system } = process.cpuUsage();
    return { rssBytes: process.memoryUsage.rss(), cpuMicros: user + system };
  },
}: MeterOptions): { read(): Promise<ResourcesNow> } {
  let last:
    { at: number; ownMs: number; programs: Map<number, number> } | undefined;

  return {
    async read() {
      const at = now();
      const mine = own();
      const ownMs = mine.cpuMicros / 1000;
      let programs: ProcessInfo[] | undefined;
      try {
        const read = await list?.();
        programs = read && descendants(read.processes, pid, read.own);
      } catch {
        programs = undefined;
      }
      if (last && at - last.at > FRESH_MS) last = undefined;
      const wall = last ? at - last.at : 0;
      const host: ResourcePart = {
        memoryMb: mb(mine.rssBytes / 1024),
        cpuPercent: last ? percent(ownMs - last.ownMs, wall, cores) : null,
      };
      let part: ResourcesNow['programs'] = null;
      if (programs) {
        // A program that started since the last reading counts from zero.
        const used = programs.reduce(
          (sum, each) =>
            sum + Math.max(0, each.cpuMs - (last?.programs.get(each.pid) ?? 0)),
          0,
        );
        part = {
          count: programs.length,
          memoryMb: mb(programs.reduce((sum, each) => sum + each.memoryKb, 0)),
          cpuPercent: last ? percent(used, wall, cores) : null,
        };
      }
      last = {
        at,
        ownMs,
        programs: new Map(programs?.map((each) => [each.pid, each.cpuMs])),
      };
      return { host, programs: part };
    },
  };
}
