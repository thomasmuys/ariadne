import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

function run(binary: string, args: string[]) {
  const result = spawnSync(process.execPath, [binary, ...args], {
    encoding: 'utf8',
    timeout: 45000,
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Process interrupted: ${result.signal}`);
  return { status: result.status, output: result.stdout + result.stderr };
}

it('type checker rejects a deliberate assignment error', () => {
  const result = run('node_modules/typescript/bin/tsc', [
    '--strict',
    '--noEmit',
    '--skipLibCheck',
    'verification/fixtures/type-error.ts',
  ]);
  expect(result.status).not.toBe(0);
  expect(result.output).toContain('TS2322');
});
it('formatter rejects deliberately unformatted code', () => {
  const result = run('node_modules/prettier/bin/prettier.cjs', [
    '--check',
    '--ignore-path',
    '.gitignore',
    'verification/fixtures/format-error.ts',
  ]);
  expect(result.status).toBe(1);
  expect(result.output).toContain('format-error.ts');
});
it('linter rejects explicit any using the production rule set', () => {
  const result = run('node_modules/eslint/bin/eslint.js', [
    '--no-ignore',
    '--no-config-lookup',
    '--config',
    'verification/eslint.fixture.config.mjs',
    'verification/fixtures/lint-error.ts',
  ]);
  expect(result.status).toBe(1);
  expect(result.output).toContain('@typescript-eslint/no-explicit-any');
});
it.each([
  ['cycle', 'no-cycles'],
  ['domain', 'domain-is-pure'],
  ['modules', 'public-module-contracts'],
])('boundary checker rejects %s', (folder, rule) => {
  const result = run(
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    [
      '--config',
      'dependency-cruiser.config.cjs',
      `verification/fixtures/${folder}`,
    ],
  );
  expect(result.status).toBe(1);
  expect(result.output).toContain(rule);
});
it('coverage includes never-imported source and uncovered branches; thresholds fail', () => {
  const args = [
    'run',
    '--config',
    'verification/fixtures/coverage/vitest.config.ts',
    '--coverage',
  ];
  const result = run('node_modules/vitest/vitest.mjs', args);
  expect(result.status, result.output).toBe(0);
  const summary: unknown = JSON.parse(
    readFileSync('coverage/verification/coverage-summary.json', 'utf8'),
  );
  if (typeof summary !== 'object' || summary === null)
    throw new Error('Invalid coverage summary');
  const key = Object.keys(summary).find((name) =>
    name.endsWith('never-imported.ts'),
  );
  expect(key).toBeDefined();
  const file: unknown = key ? Reflect.get(summary, key) : undefined;
  expect(file).toHaveProperty('lines.pct', 0);
  expect(file).toHaveProperty('branches.pct', 0);
  const failure = run('node_modules/vitest/vitest.mjs', [
    ...args,
    '--coverage.thresholds.lines=100',
    '--coverage.thresholds.branches=100',
  ]);
  expect(failure.status, failure.output).toBe(1);
  expect(failure.output).toContain('does not meet');
});
