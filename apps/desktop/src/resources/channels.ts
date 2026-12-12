import type { RendererIpc } from '../bridge-ipc.ts';

/** A window asks what Ariadne uses of the computer now (`ResourceUse`). */
export const RESOURCES_CHANNEL = 'ariadne:resources';

/** The parts of Ariadne whose memory and CPU are shown, in this order. */
export const RESOURCE_PARTS = [
  'windows',
  'web',
  'host',
  'programs',
  'graphics',
  'app',
] as const;
export type ResourcePartId = (typeof RESOURCE_PARTS)[number];

/** One part's memory in MB and CPU as a share of the whole computer. */
export interface ResourceLine {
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

export interface ResourcesApi {
  resources(): Promise<ResourceUse>;
}

export function resourcesApi(ipc: RendererIpc): ResourcesApi {
  return {
    resources: () => ipc.invoke(RESOURCES_CHANNEL) as Promise<ResourceUse>,
  };
}
