// The full-app benchmark (epic #651): seeds a workspace the size of a big
// project, opens the desktop app on it and times start, every view, the
// search palette, typing, scrolling and changes from an agent, one line
// per budget, then the app's memory and a leak tour that opens every view
// over and over. The host reads the text of the linked folders meanwhile,
// from 10 s after it starts; search inside them is timed once that first
// read is done. It builds the app with its bundled host first, as the
// installed app runs it; run it under a display:
//
//   xvfb-run -a -s "-screen 0 1400x900x24" node scripts/benchmark/run.mjs \
//     [--report <file.json>] [--compare <earlier.json or folder of them>]
//
// It exits with 1 when a budget is missed. The sizes live in
// `apps/host/src/benchmark/sizes.ts`; linked folders are made once in the
// system's temp folder and kept for the next run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  LARGE_WORKSPACE,
  SEEDED,
} from '../../apps/host/src/benchmark/sizes.ts';
import {
  build,
  commit,
  connectAgent,
  hostInfo,
  hostMemoryMb,
  launch,
  quit,
  seed,
  startHost,
  stopHost,
} from './app.mjs';
import { databaseTour } from './database.mjs';
import { folderSearch, watchFirstRead } from './folder-search.mjs';
import { inputTour } from './input.mjs';
import { appMemory, leakTour } from './memory.mjs';
import {
  BUDGETS,
  compare,
  createReport,
  earlierReport,
  reportFile,
} from './report.mjs';
import { viewsTour } from './tour.mjs';
import { trayTour } from './tray.mjs';
import { startOpened, startTime } from './window.mjs';

const { values: options } = parseArgs({
  options: {
    report: {
      type: 'string',
      default: path.join(
        os.tmpdir(),
        `ariadne-benchmark-${new Date().toISOString().slice(0, 10)}.json`,
      ),
    },
    compare: { type: 'string' },
  },
});

const temp = (name) =>
  fs.mkdtempSync(path.join(os.tmpdir(), `ariadne-benchmark-${name}-`));
const dataDir = temp('data');
const profileDir = temp('profile');
const foldersRoot = path.join(os.tmpdir(), 'ariadne-benchmark-folders');

const report = createReport();
let seeded;
let seedSeconds;
let app;
try {
  console.log('Building the app…');
  build();
  console.log('Seeding the workspace…');
  const seededAt = Date.now();
  seeded = {
    ...(await seed(dataDir, foldersRoot)),
    titles: SEEDED,
    sizes: LARGE_WORKSPACE,
  };
  seedSeconds = Math.round((Date.now() - seededAt) / 1000);
  console.log('Measuring…\n');
  await measure(seeded);
} catch (error) {
  report.fail('run', 'the benchmark', error);
} finally {
  await app?.close().catch(() => {});
  const pid = runningHost(dataDir);
  if (pid) await stopHost(pid);
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profileDir, { recursive: true, force: true });
}

/**
 * Cold start, the tours while the linked folders are first read, search
 * inside them, the host's memory and the app's, the app's memory in the
 * tray with no window, then a start with the host running and the leak
 * tour in that app.
 */
async function measure(seeded) {
  let window;
  const startedAt = Date.now();
  ({ app, window } = await launch({ dataDir, profileDir }));
  report.time(
    'start.cold',
    'start, host not running: sidebar and Home usable',
    [await startTime(window)],
    BUDGETS.coldStart,
  );
  await checkStartOpened(window, 'start.cold.held');
  const host = hostInfo(dataDir);
  const agent = await connectAgent(host);
  const firstRead = watchFirstRead(agent, seeded, startedAt);
  try {
    await viewsTour({ window, report, agent }, seeded);
    await inputTour({ window, report, agent }, seeded);
    await databaseTour({ window, report, agent }, seeded);
    await folderSearch({ report, agent, dataDir }, seeded, firstRead);
  } finally {
    firstRead.stop();
    agent.close();
  }
  const memory = hostMemoryMb(host.pid);
  if (memory === undefined) {
    report.skip('host.memory', 'host memory after the tour', 'no /proc here');
  } else {
    report.amount(
      'host.memory',
      'host memory after the tour',
      memory,
      BUDGETS.hostMemoryMb,
      'MB',
    );
  }
  await appMemory({ app, window, report }, BUDGETS);
  await trayTour({ app, report }, BUDGETS);
  // Quitting stops the host the app started; the next start finds one
  // started outside it, as after a window was closed and opened again.
  await quit(app);
  app = undefined;
  await startHost(dataDir);
  ({ app, window } = await launch({ dataDir, profileDir }));
  report.time(
    'start.warm',
    'start, host running: sidebar and Home usable',
    [await startTime(window)],
    BUDGETS.warmStart,
  );
  await checkStartOpened(window, 'start.warm.held');
  // In this second app, so the tray's line above is not after its rounds.
  await leakTour(
    { app, window, report, hostPid: hostInfo(dataDir).pid },
    seeded,
    BUDGETS,
  );
  await quit(app);
  app = undefined;
}

/**
 * Fails when the window let its held calls go because its start ran out of
 * time instead of drawing the page tree (`renderer/start-queue.ts`): a call
 * the tree needs is held back.
 */
async function checkStartOpened(window, id) {
  const how = await startOpened(window);
  if (how !== 'opened') {
    report.fail(id, 'calls held for the start', `the start ${how}`);
  }
}

/** The host still running on the data folder, if any. */
function runningHost(dataDir) {
  try {
    return hostInfo(dataDir).pid;
  } catch {
    return undefined;
  }
}

const file = reportFile({
  results: report.results,
  sizes: LARGE_WORKSPACE,
  seedSeconds,
  commit: commit(),
});
const earlier = options.compare && earlierReport(options.compare);
if (earlier) {
  const comparison = compare(report.results, earlier);
  file.comparedWith = comparison;
  console.log(
    `\nCompared with ${comparison.file} (${comparison.since}, ${comparison.commit}):`,
  );
  for (const caveat of comparison.caveats) console.log(`unlike: ${caveat}`);
  console.log(
    comparison.lines.length
      ? comparison.lines.join('\n')
      : 'nothing got slower.',
  );
} else if (options.compare)
  console.log('\nNo earlier report to compare with yet.');
fs.mkdirSync(path.dirname(options.report), { recursive: true });
fs.writeFileSync(options.report, `${JSON.stringify(file, null, 2)}\n`);
const failures = report.failures.length;
console.log(
  `\n${failures === 0 ? 'Every budget met.' : `${failures} over budget.`} Report: ${options.report}`,
);
process.exitCode = failures === 0 ? 0 : 1;
