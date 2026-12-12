import { z } from 'zod';

/**
 * What Ariadne uses of the computer right now (#1088): memory and CPU,
 * per part, for the Status panel and Settings › Diagnostics. CPU is a
 * share of the whole computer, as Windows' Task Manager shows it.
 */

/** Memory in MB and CPU in percent of the whole computer, of one part. */
export const ResourcePart = z.object({
  memoryMb: z.number().nonnegative(),
  /** Since the reading before; null on the first reading. */
  cpuPercent: z.number().nonnegative().nullable(),
});
export type ResourcePart = z.infer<typeof ResourcePart>;

/** Only these parts come from Electron. The host measures its own processes. */
const DesktopLine = ResourcePart.extend({
  id: z.enum(['windows', 'web', 'graphics', 'app']),
  count: z.number().int().nonnegative(),
});
export type DesktopLine = z.infer<typeof DesktopLine>;

const requestId = z.uuid();
export const ResourceEvents = [
  z.object({
    type: z.literal('event'),
    event: z.literal('resources.request'),
    data: z.object({ requestId }),
  }),
];

export const ResourceMethods = {
  /** Electron main answers requests while connected, even with Settings closed. */
  'resources.serve': {
    params: z.object({}).default({}),
    result: z.object({}),
  },
  'resources.answer': {
    params: z.object({
      requestId,
      lines: z
        .array(DesktopLine)
        .min(1)
        .max(4)
        .refine(
          (lines) => new Set(lines.map(({ id }) => id)).size === lines.length,
        ),
    }),
    result: z.object({ accepted: z.boolean() }),
  },
  /**
   * The host's own process (its folder-index thread included), and the
   * programs it started (agent runs, their tools and MCP servers, Git),
   * with how many there are.
   */
  'resources.now': {
    params: z.object({}).default({}),
    result: z.object({
      host: ResourcePart,
      /** Null where the system's process list could not be read. */
      programs: ResourcePart.extend({
        count: z.number().int().nonnegative(),
      }).nullable(),
    }),
  },
};

/** The parts of Ariadne whose memory and CPU are shown, in this order. */
const RESOURCE_PARTS = [
  'windows',
  'web',
  'host',
  'programs',
  'graphics',
  'app',
] as const;
export type ResourcePartId = (typeof RESOURCE_PARTS)[number];

/** One part's memory in MB and CPU as a share of the whole computer. */
interface ResourceLine {
  id: ResourcePartId;
  memoryMb: number;
  /** Null until a second reading can say. */
  cpuPercent: number | null;
  /** How many processes or programs it is, where that helps. */
  count?: number;
}

/** What Ariadne uses now (#1088). */
export interface ResourceUse {
  /** The parts that could be read: the host's two are missing without it. */
  lines: ResourceLine[];
  memoryMb: number;
  cpuPercent: number | null;
  /** Whether the background service answered, so its parts are counted. */
  host: 'connected' | 'not connected';
}

/** What each part is called. */
const PART_LABELS: Record<ResourcePartId, string> = {
  windows: 'Windows',
  web: 'Web pages',
  host: 'Background service',
  programs: 'Agent runs and tools',
  graphics: 'Graphics',
  app: 'App',
};

/** A part's name, with its count where it says something. */
export function resourcePartName(line: ResourceLine): string {
  const label = PART_LABELS[line.id];
  return (line.id === 'web' || line.id === 'programs') && line.count
    ? `${label} (${line.count})`
    : label;
}

type HostUse = z.infer<(typeof ResourceMethods)['resources.now']['result']>;
const round = (value: number) => Math.round(value * 10) / 10;

/** Diagnostics and MCP count the same parts, rounded before adding them up. */
export function resourceUse(
  desktop: DesktopLine[],
  host?: HostUse,
): ResourceUse {
  const lines: ResourceLine[] = desktop.map((line) => ({
    ...line,
    memoryMb: round(line.memoryMb),
    cpuPercent: line.cpuPercent === null ? null : round(line.cpuPercent),
  }));
  if (host) {
    lines.push({ id: 'host', count: 1, ...host.host });
    if (host.programs) lines.push({ id: 'programs', ...host.programs });
  }
  lines.sort(
    (a, b) => RESOURCE_PARTS.indexOf(a.id) - RESOURCE_PARTS.indexOf(b.id),
  );
  return {
    lines,
    memoryMb: round(lines.reduce((sum, line) => sum + line.memoryMb, 0)),
    cpuPercent: lines.every((line) => line.cpuPercent !== null)
      ? round(lines.reduce((sum, line) => sum + (line.cpuPercent ?? 0), 0))
      : null,
    host: host ? 'connected' : 'not connected',
  };
}
