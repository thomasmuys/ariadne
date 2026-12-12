import { app, BrowserWindow } from 'electron';
import { availableParallelism } from 'node:os';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { withTimeout } from '../with-timeout.ts';
import { RESOURCES_CHANNEL, type ResourceUse } from './channels.ts';
import { resourceUse, type HostUse } from './parts.ts';

/** How long a reading waits for the host; it shows the app's parts after. */
const HOST_WAIT_MS = 2_000;

/** What the background service and its programs use, if it answers. */
async function hostUse(client: HostClient): Promise<HostUse | undefined> {
  if (client.state.status !== 'connected') return undefined;
  try {
    return await withTimeout(client.call('resources.now', {}), HOST_WAIT_MS);
  } catch {
    // The host went away meanwhile: show the app's parts.
    return undefined;
  }
}

/**
 * A reading this long after the one before has no CPU: Electron's covers
 * the time since its last reading, minutes nobody watched.
 */
const FRESH_MS = 10_000;
let lastRead = 0;

/** Reads what Ariadne uses now: Electron's processes and the host's. */
async function readResources(client: HostClient): Promise<ResourceUse> {
  const host = hostUse(client);
  const windowPids = new Set(
    BrowserWindow.getAllWindows()
      .filter((window) => !window.isDestroyed())
      .map((window) => window.webContents.getOSProcessId()),
  );
  const now = Date.now();
  const fresh = now - lastRead <= FRESH_MS;
  lastRead = now;
  const metrics = app.getAppMetrics().map((metric) => ({
    pid: metric.pid,
    type: metric.type,
    memoryKb: metric.memory.workingSetSize,
    cpuPercent: fresh ? metric.cpu.percentCPUUsage : null,
  }));
  return resourceUse(metrics, windowPids, availableParallelism(), await host);
}

/** Windows ask for memory and CPU while the Status panel or Diagnostics shows. */
export function setUpResources({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  windows.handle(RESOURCES_CHANNEL, () => readResources(client));
}
