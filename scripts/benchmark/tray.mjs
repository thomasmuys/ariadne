// Ariadne in the notification area with no window (#1041): what its own
// processes use once the window has gone to the tray and the ten-minute
// rule has let it go, and their CPU while idle.
import { setTimeout as wait } from 'node:timers/promises';
import { noteProcessMemory, processMemoryKb } from './app.mjs';

/** How long the app settles before its memory is read. */
const SETTLE_MS = 5000;
/** How long its CPU is averaged over. */
const IDLE_MS = 10_000;

/**
 * Closes every window to the tray, then closes them for real as the
 * ten-minute rule does (`background/hidden-windows.ts`), and reports the
 * memory of the app's processes (main, GPU, utilities; the host has its own
 * line) and their CPU over ten idle seconds. Leaves the app running with
 * no window.
 */
export async function trayTour({ app, report }, budgets) {
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows())
      if (window.isVisible()) window.close();
  });
  await wait(1000);
  const hidden = await app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    for (const window of windows) window.destroy();
    return windows.length;
  });
  if (hidden === 0) {
    report.fail('tray.memory', 'app memory in the tray', 'no window hid');
    return;
  }
  await wait(SETTLE_MS);
  // This reading also starts the CPU's: it covers the time since the last.
  const memory = noteProcessMemory(
    report,
    await processMemoryKb(app),
    'tray.memory',
    ' in the tray',
  );
  report.amount(
    'tray.memory',
    'app memory in the tray, no window (host not counted)',
    memory,
    budgets.trayMemoryMb,
    'MB',
  );
  await wait(IDLE_MS);
  const cpu = await app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .reduce((sum, metric) => sum + metric.cpu.percentCPUUsage, 0),
  );
  report.amount(
    'tray.cpu',
    'app CPU in the tray while idle',
    cpu,
    budgets.trayCpuPercent,
    '%',
  );
}
