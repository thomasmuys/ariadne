// Measures the code's health, for the weekly code health review
// (docs/code-health-review.md). Not part of `pnpm check`: the numbers are a
// trend to watch, not a gate.
//
//   node scripts/code-health.mjs [--tests vitest.json] [--out file.json]
//                                [--compare earlier.json] [--quick]
//
// It counts what a tool can count: sizes, the budget lists, casts and other
// escapes from the type checker, files still in the flat folders, unused
// exports (knip), copied code (jscpd), migrations, dependencies, bundle sizes
// (when apps/desktop/out exists) and test times (from a Vitest JSON report).
// `--quick` skips knip and jscpd. `--compare` prints each number beside an
// earlier report's, marking the ones that went the wrong way.

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const JSCPD = 'jscpd@5.4.3';

/** Roots whose top-level files are not yet in a feature folder. */
const FLAT_ROOTS = [
  'apps/host/src',
  'apps/desktop/src',
  'apps/desktop/src/renderer',
];

/** A file this long is not over budget yet, but close enough to watch. */
const WATCH_LINES = 450;
/**
 * A function whose body spans this many lines is worth watching. Lint's
 * 120-line limit skips blank and comment lines, so the two don't compare.
 */
const WATCH_FUNCTION_LINES = 80;

/**
 * Which way is better for each measure: `down` (smaller is healthier), `up`,
 * or absent when the number only gives context.
 * @type {Record<string, 'down' | 'up'>}
 */
const BETTER = {
  'budgets.overBudgetFiles': 'down',
  'budgets.suppressions': 'down',
  'size.filesOverWatch': 'down',
  'size.functionsOverWatch': 'down',
  'types.castsPer1k': 'down',
  'types.nonNullPer1k': 'down',
  'types.anyCount': 'down',
  'types.tsIgnores': 'down',
  'types.eslintDisables': 'down',
  'modules.flatFiles': 'down',
  'deadCode.unusedFiles': 'down',
  'deadCode.unusedExports': 'down',
  'deadCode.unusedDependencies': 'down',
  'duplication.percent': 'down',
  'duplication.clones': 'down',
  'tests.testLinesPerSourceLine': 'up',
  'tests.durationSeconds': 'down',
  'tests.testMs': 'down',
  'tests.slowTests': 'down',
  'bundle.rendererKb': 'down',
  'bundle.mainKb': 'down',
  'bundle.hostKb': 'down',
};

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const files = execFileSync('git', ['ls-files', 'apps', 'packages', 'scripts'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => /\.(ts|mjs)$/.test(file) && existsSync(file));
const isTest = (file) =>
  /\.test\.ts$|test-setup\.ts$|(^|\/)test-fixtures\//.test(file);

const report = {
  date: new Date().toISOString().slice(0, 10),
  commit: execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim(),
  size: {},
  budgets: budgets(),
  types: {},
  modules: modules(),
  deadCode: null,
  duplication: null,
  tests: {},
  migrations: readdirSync('apps/host/drizzle').filter((f) => f.endsWith('.sql'))
    .length,
  dependencies: dependencies(),
  bundle: bundle(),
};

measureSource();
if (!args.includes('--quick')) {
  report.deadCode = knip();
  report.duplication = jscpd();
}
const testsFile = option('--tests');
if (testsFile) Object.assign(report.tests, testTimes(testsFile));

const out = option('--out');
if (out && args.includes('--quick')) {
  console.error('A report kept with --out needs every measure: drop --quick.');
  process.exit(1);
}
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
else console.log(JSON.stringify(report, null, 2));

const earlier = option('--compare');
if (earlier) compare(JSON.parse(readFileSync(earlier, 'utf8')), report);

/** Sizes, long functions and escapes from the type checker, from the AST. */
function measureSource() {
  const counts = {
    casts: 0,
    nonNull: 0,
    anyCount: 0,
    tsIgnores: 0,
    eslintDisables: 0,
  };
  let sourceLines = 0;
  let testLines = 0;
  let sourceFiles = 0;
  const sizes = [];
  const longFunctions = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    if (isTest(file)) {
      testLines += lines;
      continue;
    }
    sourceFiles += 1;
    sourceLines += lines;
    sizes.push({ file, lines });
    // Directive comments only, so a pattern like these in code doesn't count.
    const directive = (name) =>
      (text.match(new RegExp(`^\\s*(//|/\\*)\\s*${name}`, 'gm')) ?? []).length;
    counts.tsIgnores += directive('@ts-(ignore|expect-error|nocheck)');
    counts.eslintDisables += directive('eslint-disable');
    if (!file.endsWith('.ts')) continue;
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    walk(source, (node) => {
      if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
        const type = node.type.getText(source);
        if (type !== 'const') counts.casts += 1;
      } else if (ts.isNonNullExpression(node)) {
        counts.nonNull += 1;
      } else if (node.kind === ts.SyntaxKind.AnyKeyword) {
        counts.anyCount += 1;
      } else if (ts.isFunctionLike(node) && 'body' in node && node.body) {
        const start = source.getLineAndCharacterOfPosition(
          node.body.getStart(),
        ).line;
        const end = source.getLineAndCharacterOfPosition(
          node.body.getEnd(),
        ).line;
        if (end - start >= WATCH_FUNCTION_LINES) {
          longFunctions.push({ file, line: start + 1, lines: end - start + 1 });
        }
      }
    });
  }
  sizes.sort((a, b) => b.lines - a.lines);
  longFunctions.sort((a, b) => b.lines - a.lines);
  const per1k = (n) => Math.round((n / sourceLines) * 10000) / 10;
  report.size = {
    sourceFiles,
    sourceLines,
    filesOverWatch: sizes.filter((s) => s.lines > WATCH_LINES).length,
    largestFiles: sizes.slice(0, 10),
    functionsOverWatch: longFunctions.length,
    longestFunctions: longFunctions.slice(0, 10),
  };
  report.types = {
    ...counts,
    castsPer1k: per1k(counts.casts),
    nonNullPer1k: per1k(counts.nonNull),
  };
  report.tests.testLines = testLines;
  report.tests.testFiles = files.filter(isTest).length;
  report.tests.testLinesPerSourceLine =
    Math.round((testLines / sourceLines) * 100) / 100;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function budgets() {
  const over = JSON.parse(readFileSync('file-budgets.json', 'utf8'));
  const suppressions = JSON.parse(
    readFileSync('eslint-suppressions.json', 'utf8'),
  );
  let total = 0;
  for (const rules of Object.values(suppressions)) {
    for (const { count } of Object.values(rules)) total += count;
  }
  return {
    overBudgetFiles: Object.keys(over).length,
    suppressions: total,
    suppressedFiles: Object.keys(suppressions).length,
  };
}

/** Top-level source files of each flat root: features not yet in a folder. */
function modules() {
  const byRoot = {};
  let flatFiles = 0;
  for (const root of FLAT_ROOTS) {
    const count = readdirSync(root).filter(
      (name) =>
        name.endsWith('.ts') &&
        !isTest(name) &&
        statSync(join(root, name)).isFile(),
    ).length;
    const folders = readdirSync(root).filter((name) =>
      statSync(join(root, name)).isDirectory(),
    ).length;
    byRoot[root] = { files: count, folders };
    flatFiles += count;
  }
  return { flatFiles, byRoot };
}

function dependencies() {
  const manifests = [
    'package.json',
    'apps/host/package.json',
    'apps/desktop/package.json',
  ];
  for (const dir of readdirSync('packages'))
    manifests.push(`packages/${dir}/package.json`);
  const names = new Set();
  for (const manifest of manifests) {
    if (!existsSync(manifest)) continue;
    const json = JSON.parse(readFileSync(manifest, 'utf8'));
    for (const name of Object.keys({
      ...json.dependencies,
      ...json.devDependencies,
    })) {
      if (!name.startsWith('@ariadne/')) names.add(name);
    }
  }
  return { direct: names.size };
}

/** Sizes of the built app's bundles, after `node build.mjs --package` in apps/desktop. */
function bundle() {
  const out = 'apps/desktop/out';
  if (!existsSync(join(out, 'main.js'))) return null;
  const kb = (file) =>
    existsSync(join(out, file))
      ? Math.round(statSync(join(out, file)).size / 1024)
      : null;
  return {
    mainKb: kb('main.js'),
    rendererKb: kb('renderer.js'),
    stylesKb: kb('styles.css'),
    hostKb: kb('host/main.mjs'),
  };
}

function knip() {
  // The knip `pnpm check` runs (`pnpm knip`), with the same `knip.json`.
  const json = run('pnpm', [
    'exec',
    'knip',
    '--reporter',
    'json',
    '--no-progress',
  ]);
  const counts = {
    files: 0,
    exports: 0,
    types: 0,
    dependencies: 0,
    devDependencies: 0,
  };
  for (const issue of JSON.parse(json).issues) {
    for (const kind of Object.keys(counts))
      counts[kind] += issue[kind]?.length ?? 0;
  }
  return {
    unusedFiles: counts.files,
    unusedExports: counts.exports + counts.types,
    unusedDependencies: counts.dependencies + counts.devDependencies,
  };
}

function jscpd() {
  const dir = join(
    process.env.TMPDIR ?? '/tmp',
    `code-health-jscpd-${process.pid}`,
  );
  run('pnpm', [
    'dlx',
    JSCPD,
    'apps',
    'packages',
    'scripts',
    '--pattern',
    '**/*.{ts,mjs}',
    '--ignore',
    '**/*.test.ts,**/test-setup.ts,**/test-fixtures/**,**/node_modules/**,**/out/**,**/dist/**',
    '--min-tokens',
    '70',
    '--reporters',
    'json',
    '--output',
    dir,
    '--silent',
  ]);
  const { statistics, duplicates } = JSON.parse(
    readFileSync(join(dir, 'jscpd-report.json'), 'utf8'),
  );
  rmSync(dir, { recursive: true, force: true });
  return {
    clones: statistics.total.clones,
    percent: Math.round(statistics.total.percentage * 100) / 100,
    largest: duplicates
      .sort((a, b) => b.lines - a.lines)
      .slice(0, 10)
      .map((d) => ({
        lines: d.lines,
        first: `${d.firstFile.name}:${d.firstFile.start}`,
        second: `${d.secondFile.name}:${d.secondFile.start}`,
      })),
  };
}

/** Run time and the slowest tests, from `vitest run --reporter=json`. */
function testTimes(file) {
  const json = JSON.parse(readFileSync(file, 'utf8'));
  const tests = [];
  let start = Infinity;
  let end = 0;
  for (const result of json.testResults) {
    start = Math.min(start, result.startTime);
    end = Math.max(end, result.endTime);
    for (const test of result.assertionResults) {
      tests.push({
        name: `${result.name.replace(`${process.cwd()}/`, '')} › ${test.title}`,
        ms: test.duration ?? 0,
      });
    }
  }
  tests.sort((a, b) => b.ms - a.ms);
  return {
    count: json.numTotalTests,
    failed: json.numFailedTests,
    durationSeconds: Math.round((end - start) / 1000),
    testMs: Math.round(tests.reduce((sum, t) => sum + t.ms, 0)),
    slowTests: tests.filter((t) => t.ms > 2000).length,
    slowest: tests.slice(0, 10).map((t) => ({ ...t, ms: Math.round(t.ms) })),
  };
}

/** Runs a tool and returns what it printed, even when it exits with 1 for findings. */
function run(command, commandArgs) {
  try {
    return execFileSync(command, commandArgs, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  } catch (error) {
    if (error.status === 1 && error.stdout) return error.stdout;
    throw error;
  }
}

/** Prints each tracked number beside the earlier one; `!` marks a step the wrong way. */
function compare(before, after) {
  const read = (object, path) =>
    path.split('.').reduce((value, key) => value?.[key], object);
  const keys = Object.keys(BETTER).concat([
    'types.casts',
    'types.nonNull',
    'size.sourceLines',
    'migrations',
    'dependencies.direct',
  ]);
  console.error(`Compared with ${before.date} (${before.commit.slice(0, 7)}):`);
  for (const key of keys) {
    const was = read(before, key);
    const now = read(after, key);
    if (typeof was !== 'number' || typeof now !== 'number') {
      console.error(`? ${key}: ${was ?? 'missing'} -> ${now ?? 'missing'}`);
      continue;
    }
    const worse =
      (BETTER[key] === 'down' && now > was) ||
      (BETTER[key] === 'up' && now < was);
    console.error(`${worse ? '!' : ' '} ${key}: ${was} -> ${now}`);
  }
}
