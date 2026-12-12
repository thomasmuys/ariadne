// Ariadne in the notification area with no window (#1041): what its own
// processes use once the window has gone to the tray and the ten-minute
// rule has let it go, and their CPU while idle.
import { setTimeout as wait } from 'node:timers/promises';
import { noteProcessMemory, processMemoryKb } from './app.mjs';

/** How long the app settles before its memory is read. */
const SETTLE_MS = 5000;
/**
 * Longest wait for main to give its free JavaScript heap back. V8 does it
 * once main has been idle a while (its memory reducer): 15 to 35 s after
 * the window is destroyed on a 4-core Linux container (#1113).
 */
const HEAP_BACK_MS = 60_000;
/** How often main's heap is looked at meanwhile. */
const HEAP_POLL_MS = 2000;
/**
 * Room the heap keeps beyond its objects once given back: V8's young
 * generation alone holds a few MB, so a heap that is already small passes
 * at once instead of waiting the whole `HEAP_BACK_MS`.
 */
const HEAP_SLACK_RATIO = 1.25;
const HEAP_SLACK_BYTES = 4 * 1024 ** 2;
/** How long its CPU is averaged over. */
const IDLE_MS = 10_000;

/**
 * Waits until main's JavaScript heap holds little more than its objects, on
 * two looks in a row, or `HEAP_BACK_MS` passes. Right after a long session
 * main still holds the heap the window's traffic grew (about 100 MB more
 * than its objects), which V8 gives back on its own once main is idle: read
 * before that, the tray looked as if main had leaked. Two looks, because
 * objects not yet collected count as used and can pass one look early.
 * Whatever goes wrong here reads the tray too high, never too low.
 */
async function waitForHeapGivenBack(app) {
  const startedAt = Date.now();
  let passed = 0;
  while (Date.now() - startedAt < HEAP_BACK_MS) {
    const { heapTotal, heapUsed } = await app.evaluate(() =>
      process.memoryUsage(),
    );
    const small = heapTotal <= heapUsed * HEAP_SLACK_RATIO + HEAP_SLACK_BYTES;
    passed = small ? passed + 1 : 0;
    if (passed === 2)
      return { waited: Date.now() - startedAt, givenBack: true };
    await wait(HEAP_POLL_MS);
  }
  return { waited: Date.now() - startedAt, givenBack: false };
}

/**
 * Closes every window to the tray, then closes them for real as the
 * ten-minute rule does (`background/hidden-windows.ts`), waits for main to
 * give back its free heap (`waitForHeapGivenBack`), and reports the memory of the
 * app's processes (main, GPU, utilities; the host has its own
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
  const { waited, givenBack } = await waitForHeapGivenBack(app);
  report.note(
    'tray.heapBack',
    givenBack
      ? 'seconds main took to give back its free JavaScript heap'
      : `main's free JavaScript heap not given back within ${HEAP_BACK_MS / 1000} s`,
    waited / 1000,
    's',
  );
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
