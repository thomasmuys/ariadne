import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
    '--project',
    'verification/fixtures/tsconfig.json',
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
  expect(result.status, result.output).toBeGreaterThan(0);
  expect(result.output).toContain(rule);
});
it.each([
  'application/runtime-prefixed',
  'application/runtime-bare',
  'application/type-prefixed',
  'application/type-bare',
  'domain/runtime-prefixed',
  'domain/runtime-bare',
  'domain/type-prefixed',
  'domain/type-bare',
])('boundary checker rejects Node core imports in %s', (fixture) => {
  const result = run(
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    [
      '--config',
      'dependency-cruiser.config.cjs',
      `verification/fixtures/core-imports/${fixture}.ts`,
    ],
  );
  expect(result.status, result.output).toBeGreaterThan(0);
  expect(result.output).toContain('no-core-in-domain-or-application');
});
it('boundary checker preserves public contracts, same-module imports, and local fs.ts', () => {
  const result = run(
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    [
      '--config',
      'dependency-cruiser.config.cjs',
      'verification/fixtures/valid-imports',
    ],
  );
  expect(result.status, result.output).toBe(0);
});
it.each([
  'renderer/sqlite',
  'renderer/drizzle',
  'preload/sqlite',
  'preload/drizzle',
])('boundary checker denies native database capabilities in %s', (fixture) => {
  const result = run(
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    [
      '--config',
      'dependency-cruiser.config.cjs',
      `verification/fixtures/database-imports/src/${fixture}.ts`,
    ],
  );
  expect(result.status, result.output).toBeGreaterThan(0);
  expect(result.output).toContain('renderer-preload-no-database');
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

it('accepted control code checks real base/head diffs and rejects a candidate replacement', () => {
  const parent = resolve('.quality-tmp');
  mkdirSync(parent, { recursive: true });
  const repo = mkdtempSync(join(parent, 'control-git-'));
  if (dirname(repo) !== parent) throw new Error('Unexpected fixture directory');
  const git = (args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();
  const commit = () => {
    git(['add', '.']);
    git([
      '-c',
      'user.name=Quality Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-m',
      'Fixture revision',
    ]);
    return git(['rev-parse', 'HEAD']);
  };
  const inspect = (base: string, head: string) =>
    spawnSync(process.execPath, [resolve('tooling/control-changes-cli.ts')], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, BASE_SHA: base, HEAD_SHA: head },
    });
  try {
    git(['init']);
    writeFileSync(join(repo, 'README.md'), 'Base\n');
    const base = commit();
    writeFileSync(join(repo, 'README.md'), 'Ordinary documentation\n');
    const ordinary = inspect(base, commit());
    expect(ordinary.error).toBeUndefined();
    expect(ordinary.status, ordinary.stderr).toBe(0);
    mkdirSync(join(repo, 'tooling'));
    writeFileSync(
      join(repo, 'tooling/control-changes-cli.ts'),
      "console.log('Forged pass');\n",
    );
    const replacement = inspect(base, commit());
    expect(replacement.error).toBeUndefined();
    expect(replacement.status).toBe(1);
    expect(replacement.stderr).toContain('independent review');
    expect(replacement.stdout).not.toContain('Forged pass');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

it('accepted-base policy rejects replacing the mandatory planning validator while allowing snapshot edits', () => {
  const parent = resolve('.quality-tmp');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, 'plan-control-'));
  if (dirname(root) !== parent) throw new Error('Unexpected fixture directory');
  const repo = join(root, 'candidate');
  const accepted = join(root, 'accepted-policy');
  mkdirSync(join(repo, 'tooling'), { recursive: true });
  mkdirSync(accepted);
  const git = (args: string[]) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();
  const commit = () => {
    git(['add', '.']);
    git([
      '-c',
      'user.name=Quality Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-m',
      'Fixture revision',
    ]);
    return git(['rev-parse', 'HEAD']);
  };
  const validator = 'docs/ideation/2026-09-14/validate-plan.cjs';
  const runValidator = () =>
    spawnSync(process.execPath, [validator, '--published'], {
      cwd: repo,
      encoding: 'utf8',
    });
  try {
    git(['init']);
    cpSync(resolve('docs/ideation'), join(repo, 'docs/ideation'), {
      recursive: true,
    });
    for (const file of ['control-changes.ts', 'control-changes-cli.ts']) {
      cpSync(resolve('tooling', file), join(repo, 'tooling', file));
    }
    const base = commit();
    // Match the real workflow: extract the accepted program before changing the
    // candidate, and run that separate copy against the candidate's Git history.
    for (const file of ['control-changes.ts', 'control-changes-cli.ts']) {
      writeFileSync(
        join(accepted, file),
        git(['show', `${base}:tooling/${file}`]),
      );
    }
    const inspect = (head: string) =>
      spawnSync(process.execPath, [join(accepted, 'control-changes-cli.ts')], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, BASE_SHA: base, HEAD_SHA: head },
      });
    const original = runValidator();
    expect(original.error).toBeUndefined();
    expect(original.status, original.stderr).toBe(0);
    writeFileSync(
      join(repo, 'docs/ideation/2026-09-14/dependency-verification.json'),
      '[]\n',
    );
    writeFileSync(
      join(repo, 'docs/ideation/2026-09-14/README.md'),
      'Historical snapshot update\n',
    );
    const dataOnly = inspect(commit());
    expect(dataOnly.error).toBeUndefined();
    expect(dataOnly.status, dataOnly.stderr).toBe(0);
    const invalidData = runValidator();
    expect(invalidData.status).toBe(1);
    expect(invalidData.stderr).toContain('0 !== 93');
    writeFileSync(
      join(repo, validator),
      "console.log('Validation disabled');\n",
    );
    const disabled = runValidator();
    expect(disabled.status, disabled.stderr).toBe(0);
    const replacement = inspect(commit());
    expect(replacement.error).toBeUndefined();
    expect(replacement.status, replacement.stdout).toBe(1);
    expect(replacement.stderr).toContain(validator);
    expect(replacement.stderr).toContain('independent review');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
