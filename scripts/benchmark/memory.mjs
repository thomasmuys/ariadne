// The app's memory after the tours, and a leak tour (#1087): every view
// and a few pages opened and left over and over, garbage collected after
// each round. Memory that keeps growing round after round is a leak.
import { setTimeout as wait } from 'node:timers/promises';
import { steadyGrowth } from '../../apps/host/src/benchmark/growth.ts';
import { hostMemoryMb } from './app.mjs';
import { EDITOR, goHome, openPage, step } from './steps.mjs';
import { shown } from './window.mjs';

/** Rounds left out while caches fill and code is compiled. */
const WARM_UP = 8;
/** Rounds measured after them: enough for `steadyGrowth`. */
const ROUNDS = 16;

/** Views the leak tour opens each round, by their sidebar row. */
const VIEWS = [
  ['#open-tasks', '#tasks li.task'],
  ['#open-runs', '#runs .runs-item'],
  ['#open-chat', '#chat .chat-item'],
  ['#open-mail', '#mail .mail-item'],
  ['#open-calendar', '#calendar .time-event'],
];

/** The window's JavaScript heap in bytes, once its garbage is collected. */
async function windowHeap(session) {
  await session.send('HeapProfiler.collectGarbage');
  const { usedSize } = await session.send('Runtime.getHeapUsage');
  return usedSize;
}

/**
 * Each of the app's processes by kind (main, the window, GPU, utilities)
 * with a line each, their sum against `budgets.appMemoryMb`, and the
 * window's JavaScript heap against `budgets.windowHeapMb`. The host has its
 * own line.
 */
export async function appMemory({ app, window, report }, budgets) {
  await step(report, 'app.memory', 'app memory after the tour', async () => {
    const metrics = await app.evaluate(({ app: electronApp }) =>
      electronApp.getAppMetrics().map((metric) => ({
        type: metric.type,
        kb: metric.memory.workingSetSize,
      })),
    );
    const byType = new Map();
    for (const { type, kb } of metrics)
      byType.set(type, (byType.get(type) ?? 0) + kb);
    for (const [type, kb] of [...byType].sort(([a], [b]) => a.localeCompare(b)))
      report.note(
        `app.memory.${type}`,
        `${type} process memory`,
        kb / 1024,
        'MB',
      );
    const total = metrics.reduce((sum, { kb }) => sum + kb, 0);
    report.amount(
      'app.memory',
      'app memory after the tour, every process but the host',
      total / 1024,
      budgets.appMemoryMb,
      'MB',
    );
    const session = await window.context().newCDPSession(window);
    try {
      report.amount(
        'window.heap',
        'window JavaScript heap after the tour, garbage collected',
        (await windowHeap(session)) / 1024 ** 2,
        budgets.windowHeapMb,
        'MB',
      );
    } finally {
      await session.detach();
    }
  });
}

/** The main process's working set in KB. */
const mainMemoryKb = (app) =>
  app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Browser')
      .reduce((sum, metric) => sum + metric.memory.workingSetSize, 0),
  );

/** One round: every view, two pages, the long page, then Home. */
async function round(window, seeded) {
  for (const [click, ready] of VIEWS) {
    await window.click(click);
    await shown(window, ready);
  }
  await openPage(window, seeded.pageTitles[0]);
  await openPage(window, seeded.titles.longPage);
  await openPage(window, seeded.pageTitles[1]);
  await shown(window, EDITOR);
  await goHome(window);
}

/**
 * Opens and leaves every view and a few pages `WARM_UP + ROUNDS` times and
 * fails when the window's heap keeps growing by more than
 * `budgets.windowLeakKbPerRound` a round. The host's memory over the same
 * rounds is noted: its own leak check is in `pnpm check:slow`
 * (`benchmark/leak.test.ts`), and its resident memory moves with the
 * folder reads that may still run here.
 */
export async function leakTour(
  { app, window, report, hostPid },
  seeded,
  budgets,
) {
  await step(report, 'leak.window', 'window memory over rounds', async () => {
    const session = await window.context().newCDPSession(window);
    try {
      const heap = [];
      const host = [];
      const main = [];
      for (let at = 0; at < WARM_UP + ROUNDS; at++) {
        await round(window, seeded);
        // Let closed views finish their timers and late answers.
        await wait(200);
        heap.push(await windowHeap(session));
        host.push(hostMemoryMb(hostPid));
        main.push(await mainMemoryKb(app));
      }
      const growth = steadyGrowth(heap, WARM_UP);
      report.amount(
        'leak.window',
        `window heap growth per round of every view and three pages, over ${ROUNDS} rounds`,
        growth.perRound / 1024,
        budgets.windowLeakKbPerRound,
        'KB',
      );
      report.note(
        'leak.main',
        'main process memory growth per round of the same',
        steadyGrowth(main, WARM_UP).perRound,
        'KB',
      );
      if (host.every((each) => each !== undefined)) {
        report.note(
          'leak.host',
          'host memory growth per round of the same',
          steadyGrowth(host, WARM_UP).perRound * 1024,
          'KB',
        );
      }
    } finally {
      await session.detach();
    }
  });
}
