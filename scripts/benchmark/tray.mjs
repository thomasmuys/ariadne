// Ariadne in the notification area with no window (#1041): what its own
// processes use once the window has gone to the tray and the ten-minute
// rule has let it go, and their CPU while idle.
import { setTimeout as wait } from 'node:timers/promises';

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
  const metrics = () =>
    app.evaluate(({ app: electronApp }) =>
      electronApp.getAppMetrics().map((metric) => ({
        type: metric.type,
        kb: metric.memory.workingSetSize,
        cpu: metric.cpu.percentCPUUsage,
      })),
    );
  const settled = await metrics();
  const memory = settled.reduce((sum, each) => sum + each.kb, 0);
  const byType = new Map();
  for (const { type, kb } of settled)
    byType.set(type, (byType.get(type) ?? 0) + kb);
  for (const [type, kb] of byType)
    report.note(
      `tray.memory.${type}`,
      `${type} process memory in the tray`,
      kb / 1024,
      'MB',
    );
  report.amount(
    'tray.memory',
    'app memory in the tray, no window (host not counted)',
    memory / 1024,
    budgets.trayMemoryMb,
    'MB',
  );
  // percentCPUUsage covers the time since the last call: read twice.
  await wait(IDLE_MS);
  const cpu = (await metrics()).reduce((sum, each) => sum + each.cpu, 0);
  report.amount(
    'tray.cpu',
    'app CPU in the tray while idle',
    cpu,
    budgets.trayCpuPercent,
    '%',
  );
}
