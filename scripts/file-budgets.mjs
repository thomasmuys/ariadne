// Keeps source files small enough to read in one go. Run by `pnpm check`.
//
// Every file has a line budget (see BUDGETS). Files that were already over it
// are listed in file-budgets.json with their size at the time: they may shrink
// but never grow. `--update` lowers those numbers and drops files that fit
// again; it never raises one. See docs/engineering.md, "Budgets".
//
// Both lists are also compared with the branch's base (BUDGET_BASE, else where
// the branch left origin/main): a new entry or a higher number fails, so
// neither list can be used to make a check pass. A file Git sees as renamed
// (moved with its content mostly unchanged) keeps its old entries under its
// new path; rename its keys in both lists.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const BASELINE = 'file-budgets.json';
const SUPPRESSIONS = 'eslint-suppressions.json';

/** Lines allowed per kind of file, first match wins. */
const BUDGETS = [
  { test: /\.test\.ts$/, lines: 1200 },
  { test: /\.ts$/, lines: 600 },
  { test: /\.mjs$/, lines: 600 },
  { test: /\.css$/, lines: 800 },
];

const update = process.argv.includes('--update');
const files = execFileSync(
  'git',
  ['ls-files', '-co', '--exclude-standard', 'apps', 'packages', 'scripts'],
  {
    encoding: 'utf8',
  },
)
  .split('\n')
  .filter((file) => BUDGETS.some((budget) => budget.test.test(file)));

/** @type {Record<string, number>} */
const baseline = read(BASELINE);
/** @type {Record<string, number>} */
const next = {};
const problems = [];

for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue; // deleted but not yet staged
  }
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  const budget = BUDGETS.find((b) => b.test.test(file)).lines;
  const allowed = baseline[file];
  if (lines <= budget) {
    if (allowed !== undefined && !update) {
      problems.push(
        `${file} fits its budget again: run \`pnpm budgets:update\` to drop it from ${BASELINE}.`,
      );
    }
    continue;
  }
  if (allowed === undefined) {
    problems.push(
      `${file} has ${lines} lines; the budget is ${budget}. Split it by responsibility (docs/engineering.md).`,
    );
    continue;
  }
  if (lines > allowed) {
    problems.push(
      `${file} grew to ${lines} lines; it may not grow past ${allowed} until it is split (budget ${budget}).`,
    );
  }
  next[file] = Math.min(lines, allowed);
  if (lines < allowed && !update) {
    problems.push(
      `${file} shrank to ${lines} lines: run \`pnpm budgets:update\` to lock that in.`,
    );
  }
}

for (const file of Object.keys(baseline)) {
  if (!files.includes(file) && !update)
    problems.push(`${file} is gone: run \`pnpm budgets:update\`.`);
}

problems.push(...growthSinceBase());

/** Entries added or raised in the lists since the branch's base commit. */
function growthSinceBase() {
  const base = baseCommit();
  if (base === undefined) {
    console.warn(
      'No origin/main to compare the budget lists with; skipped that check.',
    );
    return [];
  }
  const found = [];
  const before = readAt(base, BASELINE);
  const was = readAt(base, SUPPRESSIONS);
  if (before === undefined || was === undefined) return found; // lists are new
  const movedFrom = renamesSince(base);
  const old = (file) => movedFrom.get(file) ?? file;
  for (const [file, lines] of Object.entries(read(BASELINE))) {
    const allowed = before[old(file)];
    if (allowed === undefined || lines > allowed) {
      found.push(
        `${BASELINE} may not gain or raise entries (${file}). Split the file instead.`,
      );
    }
  }
  for (const [file, rules] of Object.entries(read(SUPPRESSIONS))) {
    for (const [rule, { count }] of Object.entries(rules)) {
      if (count > (was[old(file)]?.[rule]?.count ?? 0)) {
        found.push(
          `${SUPPRESSIONS} may not gain or raise entries (${file}, ${rule}). Fix the code instead.`,
        );
      }
    }
  }
  return found;
}

/** New path to old path of every file moved since the base commit. */
function renamesSince(base) {
  const moved = new Map();
  let out;
  try {
    out = execFileSync(
      'git',
      ['diff', '--name-status', '-z', '--find-renames', base, '--'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    return moved;
  }
  const parts = out.split('\0');
  for (let i = 0; i < parts.length - 1;) {
    const kind = parts[i];
    if (kind.startsWith('R') || kind.startsWith('C')) {
      if (kind.startsWith('R')) moved.set(parts[i + 2], parts[i + 1]);
      i += 3;
    } else {
      i += 2;
    }
  }
  return moved;
}

function baseCommit() {
  const git = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  try {
    return process.env.BUDGET_BASE
      ? git('rev-parse', process.env.BUDGET_BASE)
      : git('merge-base', 'HEAD', 'origin/main');
  } catch {
    return undefined;
  }
}

function read(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function readAt(commit, file) {
  try {
    return JSON.parse(
      execFileSync('git', ['show', `${commit}:${file}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return undefined; // the list did not exist yet
  }
}

if (update) {
  const sorted = Object.fromEntries(
    Object.entries(next).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
  const left = problems.filter((p) => !p.includes('budgets:update'));
  if (left.length > 0) {
    console.error(left.join('\n'));
    process.exitCode = 1;
  }
} else if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
