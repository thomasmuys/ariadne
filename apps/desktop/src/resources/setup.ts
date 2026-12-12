import { resourceUse, type RpcResult } from '@ariadne/contracts';
import { app, BrowserWindow } from 'electron';
import { availableParallelism } from 'node:os';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { withTimeout } from '../with-timeout.ts';
import { RESOURCES_CHANNEL, type ResourceUse } from './channels.ts';
import { desktopParts } from './parts.ts';

/** How long a reading waits for the host; it shows the app's parts after. */
const HOST_WAIT_MS = 2_000;

/** What the background service and its programs use, if it answers. */
async function hostUse(
  client: HostClient,
): Promise<RpcResult<'resources.now'> | undefined> {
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

function readDesktop() {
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
  return desktopParts(metrics, windowPids, availableParallelism());
}

/** Windows ask for memory and CPU while the Status panel or Diagnostics shows. */
export function setUpResources({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  windows.handle(RESOURCES_CHANNEL, async (): Promise<ResourceUse> => {
    const host = hostUse(client);
    return resourceUse(readDesktop(), await host);
  });
  client.onState((state) => {
    if (state.status !== 'connected') return;
    client
      .call('resources.serve')
      .catch((error: unknown) =>
        console.warn('[resources] Could not serve desktop readings', error),
      );
  });
  client.onEvent((event) => {
    if (event.event !== 'resources.request') return;
    const { requestId } = event.data;
    client
      .call('resources.answer', { requestId, lines: readDesktop() })
      // If the host disconnected, it has already dropped the request.
      .catch(() => undefined);
  });
}
