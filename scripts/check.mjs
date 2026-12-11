// Runs every check `pnpm check` makes at once, and says how long each took.
//
// The checks are independent, and most of them use one core while the tests
// wait on processes and sockets, so side by side they finish in about the
// time of the slowest. Each check's output is held and printed whole when it
// ends, failures last, so lines of different checks never mix.
//
// `--slow` runs the slow test suites instead (`pnpm check:slow`). See
// docs/engineering.md, "Checks".

import { spawn } from 'node:child_process';
import { constants, setPriority } from 'node:os';

const BACKGROUND_PRIORITY = constants.priority.PRIORITY_BELOW_NORMAL;

// Lint runs as three processes, one per large program: each builds the types
// of only the files it lints, so together they take a third of the time.
const LINT = 'eslint --max-warnings 0';
const OTHERS =
  '--ignore-pattern "apps/host/**" --ignore-pattern "apps/desktop/**"';

/**
 * `[name, command, background]`. Background checks run at a lower priority:
 * the tests often wait on processes and sockets they start, and the other
 * checks use the cores meanwhile without slowing the tests down.
 */
const CHECKS = process.argv.includes('--slow')
  ? [['slow tests', 'vitest run --project=slow', false]]
  : [
      ['tests', 'vitest run --project=!slow', false],
      ['typecheck', 'pnpm -r --parallel typecheck', true],
      ['lint (host)', `${LINT} apps/host`, true],
      ['lint (desktop)', `${LINT} apps/desktop`, true],
      ['lint (the rest)', `${LINT} . ${OTHERS}`, true],
      [
        'import rules',
        'depcruise apps packages scripts --output-type err',
        true,
      ],
      ['file budgets', 'node scripts/file-budgets.mjs', true],
      ['pinned actions', 'node scripts/pinned-actions.mjs', true],
      ['format', 'prettier --check . --cache --log-level warn', true],
      ['guide', 'pnpm --filter @ariadne/guide build', true],
    ];

/** Runs one check, holding its output; answers how it went. */
function run([name, command, background]) {
  const started = Date.now();
  return new Promise((resolve) => {
    // A shell, so `pnpm` and the binaries in node_modules/.bin are found on
    // Windows too (pnpm puts .bin on PATH for scripts).
    const child = spawn(command, {
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: process.stdout.isTTY ? '1' : '0' },
    });
    if (background && child.pid !== undefined) {
      // Children it starts from now on inherit this; a race lost costs only speed.
      try {
        setPriority(child.pid, BACKGROUND_PRIORITY);
      } catch {
        // Not allowed here: run at the normal priority.
      }
    }
    const output = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    const finish = (code, error) => {
      const seconds = (Date.now() - started) / 1000;
      if (error) output.push(Buffer.from(`${error.message}\n`));
      resolve({ name, ok: code === 0, seconds, output: Buffer.concat(output) });
    };
    child.on('error', (error) => finish(1, error));
    child.on('close', (code) => finish(code));
  });
}

function report({ name, ok, seconds, output }) {
  const mark = ok ? 'ok    ' : 'FAILED';
  const text = output.toString().trimEnd();
  console.log(`\n── ${mark} ${name} (${seconds.toFixed(1)} s)`);
  if (text && !ok) console.log(text);
}

const started = Date.now();
const results = await Promise.all(
  CHECKS.map((check) =>
    run(check).then((result) => {
      // Passing checks say so as they end; failures come last, whole.
      if (result.ok) report(result);
      return result;
    }),
  ),
);
const failed = results.filter((result) => !result.ok);
for (const result of failed) report(result);

const total = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  failed.length
    ? `\n${failed.length} of ${results.length} checks failed (${total} s): ${failed.map((r) => r.name).join(', ')}`
    : `\nAll ${results.length} checks passed (${total} s).`,
);
process.exitCode = failed.length ? 1 : 0;
