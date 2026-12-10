// The full-app benchmark (epic #651): seeds a workspace the size of a big
// project, opens the desktop app on it and times start, every view, the
// search palette, typing, scrolling and changes from an agent, one line
// per budget. Build the app first and run it under a display:
//
//   pnpm --filter @ariadne/desktop build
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
  commit,
  connectAgent,
  hostInfo,
  hostMemoryMb,
  launch,
  quit,
  seed,
  stopHost,
} from './app.mjs';
import { inputTour } from './input.mjs';
import {
  BUDGETS,
  compare,
  createReport,
  earlierReport,
  reportFile,
} from './report.mjs';
import { viewsTour } from './tour.mjs';
import { startTime } from './window.mjs';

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

console.log('Seeding the workspace…');
const seededAt = Date.now();
const seeded = {
  ...(await seed(dataDir, foldersRoot)),
  titles: SEEDED,
  sizes: LARGE_WORKSPACE,
};
const seedSeconds = Math.round((Date.now() - seededAt) / 1000);
console.log(`Measuring…\n`);

const report = createReport();
let hostPid;
let app;
try {
  let window;
  ({ app, window } = await launch({ dataDir, profileDir }));
  report.time(
    'start.cold',
    'start, host not running: sidebar and Home usable',
    [await startTime(window)],
    BUDGETS.coldStart,
  );
  const host = hostInfo(dataDir);
  hostPid = host.pid;
  const agent = await connectAgent(host);
  const context = { window, report, agent };
  try {
    await viewsTour(context, seeded);
    await inputTour(context, seeded);
  } finally {
    agent.close();
  }
  const memory = hostMemoryMb(hostPid);
  if (memory === undefined)
    report.skip('host.memory', 'host memory after the tour', 'no /proc here');
  else
    report.amount(
      'host.memory',
      'host memory after the tour',
      memory,
      BUDGETS.hostMemoryMb,
      'MB',
    );
  await quit(app);
  ({ app, window } = await launch({ dataDir, profileDir }));
  report.time(
    'start.warm',
    'start, host running: sidebar and Home usable',
    [await startTime(window)],
    BUDGETS.warmStart,
  );
  await quit(app);
  app = undefined;
} catch (error) {
  report.fail('run', 'the benchmark', error);
} finally {
  await app?.close().catch(() => {});
  if (hostPid) await stopHost(hostPid);
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profileDir, { recursive: true, force: true });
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
