// The budgets from epic #651 and the report the benchmark prints and keeps.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Milliseconds unless the name says otherwise. */
export const BUDGETS = {
  coldStart: 2000,
  warmStart: 1000,
  openView: 300,
  openPage: 300,
  openLongPage: 500,
  searchWords: 100,
  searchMeaning: 500,
  findFile: 200,
  searchText: 300,
  typing: { p95: 16, max: 50 },
  scrolling: { p95: 34, max: 100 },
  agentChange: 200,
  bulkEdit: 1000,
  hostMemoryMb: 1536,
  // Linux counts the libraries Electron shares with other processes; the
  // plan's 300 MB for app and host together is for a small workspace.
  //
  // Read after the leak tour, once main has given back its free JavaScript
  // heap (#1113): about 390 MB on a 4-core Linux container (main 200, GPU
  // 123, utilities 76), the same as without the tour.
  trayMemoryMb: 450,
  trayCpuPercent: 1,
  // #1087, measured on a 4-core Linux container: app 721 MB (Linux counts
  // shared libraries), window heap 64 MB, leak tour 36 KB a round. Speed
  // wins over memory when they trade off: these catch memory that grows
  // without bound, not a cache that keeps a view within its budget.
  appMemoryMb: 1024,
  windowHeapMb: 192,
  windowLeakKbPerRound: 128,
};

/** Units of memory: a comparison calls a rise in one "bigger", not "slower". */
const MEMORY_UNITS = new Set(['MB', 'KB']);

/** A time or memory this much worse than the report compared with is called out. */
const SLOWER_BY = 0.25;

/** The middle of a list of numbers. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The value `share` of the way up a list of numbers (0.95 for p95). */
export function percentile(values, share) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
}

const round = (value) => Math.round(value * 10) / 10;

/**
 * Collects one line per budget. Each result has an `id` that stays the same
 * from run to run, so reports can be compared.
 */
export function createReport() {
  const results = [];
  const print = (result) => {
    const mark = result.pass === null ? 'skip' : result.pass ? 'ok  ' : 'FAIL';
    console.log(`${mark} ${result.text}`);
  };
  const add = (result) => {
    results.push(result);
    print(result);
  };
  return {
    results,
    /** A time with a budget: the median of `samples` against `budget`. */
    time(id, name, samples, budget) {
      const value = round(median(samples));
      add({
        id,
        text: `${name}: ${value} ms (budget ${budget} ms, median of ${samples.length})`,
        value,
        budget,
        samples: samples.map(round),
        pass: value <= budget,
      });
    },
    /** Frame or keystroke times against a p95 and a max budget. */
    frames(id, name, samples, budget) {
      const p95 = round(percentile(samples, 0.95));
      const max = round(Math.max(...samples));
      add({
        id,
        text: `${name}: p95 ${p95} ms, max ${max} ms over ${samples.length} (budget p95 ${budget.p95}, max ${budget.max})`,
        value: p95,
        max,
        budget,
        pass: p95 <= budget.p95 && max <= budget.max,
      });
    },
    /** Any other number against a ceiling. */
    amount(id, name, value, budget, unit) {
      add({
        id,
        text: `${name}: ${round(value)} ${unit} (budget ${budget} ${unit})`,
        value: round(value),
        unit,
        budget,
        pass: value <= budget,
      });
    },
    /** A measurement that could not run here, and why. */
    skip(id, name, why) {
      add({ id, text: `${name}: skipped, ${why}`, value: null, pass: null });
    },
    /** A measurement that broke, which counts as a miss. */
    fail(id, name, error) {
      const why = String(error?.message ?? error).split('\n')[0];
      add({
        id,
        text: `${name}: could not measure (${why})`,
        value: null,
        pass: false,
      });
    },
    /** A number worth keeping without a budget of its own. */
    note(id, name, value, unit) {
      results.push({
        id,
        text: `${name}: ${round(value)} ${unit}`,
        value: round(value),
        unit,
        pass: null,
        note: true,
      });
      console.log(`     ${name}: ${round(value)} ${unit}`);
    },
    get failures() {
      return results.filter((result) => result.pass === false);
    },
  };
}

/** What a report runs on. */
function thisMachine() {
  return {
    platform: `${os.platform()} ${os.release()}`,
    cpus: `${os.cpus().length} × ${os.cpus()[0]?.model ?? 'unknown'}`,
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
  };
}

/** The report as kept in a file, with what it ran on. */
export function reportFile({ results, sizes, seedSeconds, commit }) {
  return {
    date: new Date().toISOString(),
    commit,
    machine: thisMachine(),
    sizes,
    seedSeconds,
    results,
  };
}

/**
 * Lines comparing `results` with an earlier report: what got more than
 * `SLOWER_BY` worse, and budgets that passed before and miss now. Its
 * `caveats` say what besides the code differs between the two runs.
 */
export function compare(results, earlierPath) {
  const earlier = JSON.parse(fs.readFileSync(earlierPath, 'utf8'));
  return {
    file: earlierPath,
    ...differences(results, earlier),
    caveats: caveats(results, earlier, thisMachine()),
  };
}

/**
 * What makes two runs unlike besides the code (#870): another machine
 * (cloud machines of the same size differed by half), or the first
 * read of the linked folders running during one run's tours and not the
 * other's, which makes everything timed meanwhile slower.
 */
export function caveats(results, earlier, machine) {
  const lines = [];
  const then = earlier.machine;
  if (
    then &&
    (then.cpus !== machine.cpus || then.memoryGb !== machine.memoryGb)
  ) {
    lines.push(
      `another machine: ${then.cpus}, ${then.memoryGb} GB then; ${machine.cpus}, ${machine.memoryGb} GB now. Run both commits here before calling anything slower.`,
    );
  }
  const reading = (list) =>
    list.some((result) => result.id === 'files.readAtToursEnd');
  if (reading(results) !== reading(earlier.results)) {
    lines.push(
      `the first read of the linked folders ran during ${reading(results) ? 'these tours only' : 'the earlier tours only'}: what is timed meanwhile is slower then.`,
    );
  }
  return lines;
}

/** Days back the report to compare with should be, when there is one. */
const WEEK_DAYS = 7;

/**
 * The report in `folder` to compare with: the newest at least a week old,
 * else the oldest. Reports are named by date (`2026-12-10.json`).
 */
function reportAWeekBefore(folder, today) {
  const cutoff = new Date(today.getTime() - WEEK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const dated = fs
    .readdirSync(folder)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .filter((name) => name.slice(0, 10) < today.toISOString().slice(0, 10))
    .sort();
  const pick =
    dated.filter((name) => name.slice(0, 10) <= cutoff).at(-1) ?? dated[0];
  return pick && path.join(folder, pick);
}

/**
 * The report to compare with: `target` itself, or for a folder the one a
 * week before; undefined when there is none yet.
 */
export function earlierReport(target, today = new Date()) {
  if (!fs.existsSync(target)) return undefined;
  return fs.statSync(target).isDirectory()
    ? reportAWeekBefore(target, today)
    : target;
}

function differences(results, earlier) {
  const before = new Map(earlier.results.map((result) => [result.id, result]));
  const lines = [];
  for (const result of results) {
    const old = before.get(result.id);
    if (
      !old ||
      typeof old.value !== 'number' ||
      typeof result.value !== 'number'
    )
      continue;
    // Growth per round wobbles around zero, so a share of it means nothing;
    // its budget says when it is a leak.
    if (result.id.startsWith('leak.')) {
      if (old.pass === true && result.pass === false)
        lines.push(
          `now over budget ${result.id}: ${old.value} → ${result.value}`,
        );
      continue;
    }
    if (old.value > 0 && result.value > old.value * (1 + SLOWER_BY)) {
      const percent = Math.round((result.value / old.value - 1) * 100);
      const word = MEMORY_UNITS.has(result.unit) ? 'bigger' : 'slower';
      lines.push(
        `${word} ${result.id}: ${old.value} → ${result.value} (+${percent}%)`,
      );
    } else if (old.pass === true && result.pass === false) {
      lines.push(
        `now over budget ${result.id}: ${old.value} → ${result.value}`,
      );
    }
  }
  return { since: earlier.date, commit: earlier.commit, lines };
}
