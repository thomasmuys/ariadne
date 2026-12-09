// Keeps source files small enough to read in one go. Run by `pnpm check`.
//
// Every file has a line budget (see BUDGETS). Files that were already over it
// are listed in file-budgets.json with their size at the time: they may shrink
// but never grow. `--update` lowers those numbers and drops files that fit
// again; it never raises one. See docs/engineering.md, "Budgets".

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const BASELINE = 'file-budgets.json';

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
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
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
