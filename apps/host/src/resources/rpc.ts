import {
  resourceUse,
  type DesktopLine,
  type ResourceUse,
  type RpcResult,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  sendEvent,
  type Connection,
  type HostFeature,
} from '../host-feature.ts';
import { createResourceMeter } from './meter.ts';
import { processLister } from './process-list.ts';

const DESKTOP_WAIT_MS = 2_000;
const CPU_SAMPLE_MS = 1_000;

export type ReadResources = () => Promise<{
  at: string;
  use: ResourceUse;
  desktop: boolean;
  programs: boolean;
}>;

/** Read Electron on demand. One request covers all agents asking at once. */
export function resourcesFeature(
  meter = createResourceMeter({ list: processLister() }),
): HostFeature<'resources.now' | 'resources.serve' | 'resources.answer'> & {
  agentTools: { resources: ReadResources };
} {
  let desktop: Connection | undefined;
  let waiting:
    { requestId: string; finish(lines?: DesktopLine[]): void } | undefined;
  let reading: ReturnType<ReadResources> | undefined;
  let hostReading: Promise<RpcResult<'resources.now'>> | undefined;

  // A simultaneous Diagnostics refresh must not race the CPU baseline.
  function readHost() {
    hostReading ??= meter.read().finally(() => {
      hostReading = undefined;
    });
    return hostReading;
  }

  function readDesktop(
    connection: Connection,
  ): Promise<DesktopLine[] | undefined> {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const timer = setTimeout(() => finish(), DESKTOP_WAIT_MS);
      function finish(lines?: DesktopLine[]) {
        clearTimeout(timer);
        waiting = undefined;
        resolve(lines);
      }
      waiting = { requestId, finish };
      sendEvent(connection, {
        type: 'event',
        event: 'resources.request',
        data: { requestId },
      });
    });
  }

  async function sample() {
    const at = new Date().toISOString();
    const [host, lines] = await Promise.all([
      readHost(),
      desktop && readDesktop(desktop),
    ]);
    return {
      at,
      use: resourceUse(lines ?? [], host),
      desktop: !!lines,
      programs: !!host.programs,
    };
  }

  async function snapshot() {
    const first = await sample();
    // After an idle spell CPU needs a second sample, even with Settings closed.
    if (first.use.cpuPercent !== null) return first;
    await delay(CPU_SAMPLE_MS);
    return sample();
  }

  return {
    handlers: {
      'resources.now': readHost,
      'resources.serve': (_, connection) => {
        if (connection !== desktop) waiting?.finish();
        desktop = connection;
        return {};
      },
      'resources.answer': ({ requestId, lines }, connection) => {
        if (connection !== desktop || waiting?.requestId !== requestId)
          return { accepted: false };
        waiting.finish(lines);
        return { accepted: true };
      },
    },
    disconnect(connection) {
      if (connection !== desktop) return;
      desktop = undefined;
      waiting?.finish();
    },
    agentTools: {
      resources() {
        reading ??= snapshot().finally(() => {
          reading = undefined;
        });
        return reading;
      },
    },
  };
}
