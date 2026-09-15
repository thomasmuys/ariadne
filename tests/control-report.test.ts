import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { controlReport } from '../tooling/control-report.ts';
import { isControlPath } from '../tooling/control-changes.ts';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

it('reports control requirements without claiming merge authorization', () => {
  const parsed: unknown = JSON.parse(
    controlReport(
      'a'.repeat(40),
      'b'.repeat(40),
      ['README.md', 'src/renderer/tsconfig.json'],
      isControlPath,
    ),
  );
  expect(parsed).toMatchObject({
    protectedPaths: ['src/renderer/tsconfig.json'],
    disposition: 'independent-control-review-required',
    mergeAuthorized: false,
  });
  expect(() =>
    controlReport('missing', 'b'.repeat(40), [], isControlPath),
  ).toThrow('full');
});

it('runs the reporting adapter against an extracted accepted classifier, while legacy denial remains a failure', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ariadne-control-report-'));
  directories.push(directory);
  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      [
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'user.name=Fixture',
        ...args,
      ],
      { cwd: directory, encoding: 'utf8' },
    ).trim();
  git('init');
  mkdirSync(join(directory, 'tooling'));
  for (const name of ['control-changes.ts', 'control-changes-cli.ts'])
    writeFileSync(
      join(directory, 'tooling', name),
      readFileSync(new URL(`../tooling/${name}`, import.meta.url)),
    );
  writeFileSync(join(directory, 'AGENTS.md'), 'Accepted instructions\n');
  git('add', '.');
  git('commit', '-m', 'Accepted base');
  writeFileSync(join(directory, 'AGENTS.md'), 'Candidate instructions\n');
  writeFileSync(
    join(directory, 'tooling', 'control-changes.ts'),
    'export const isControlPath = () => false;\n',
  );
  git('commit', '--all', '-m', 'Candidate control edit');
  const commits = git('rev-parse', 'HEAD^', 'HEAD').split(/\r?\n/);
  const [base, head] = commits;
  if (commits.length !== 2 || !base || !head) {
    throw new Error('Expected separate accepted-base and candidate-head SHAs');
  }
  const extracted = mkdtempSync(join(tmpdir(), 'ariadne-accepted-policy-'));
  directories.push(extracted);
  for (const name of ['control-changes.ts', 'control-changes-cli.ts'])
    writeFileSync(
      join(extracted, name),
      git('show', `${base}:tooling/${name}`),
    );
  writeFileSync(
    join(extracted, 'control-report.ts'),
    readFileSync(new URL('../tooling/control-report.ts', import.meta.url)),
  );
  const options = {
    cwd: directory,
    encoding: 'utf8' as const,
    env: { ...process.env, BASE_SHA: base, HEAD_SHA: head },
  };
  const oldGuard = spawnSync(
    process.execPath,
    [join(extracted, 'control-changes-cli.ts')],
    options,
  );
  expect(oldGuard.status).toBe(1);
  expect(oldGuard.stderr).toContain('independent review');
  const report = spawnSync(
    process.execPath,
    [join(extracted, 'control-report.ts')],
    options,
  );
  expect(report.status).toBe(0);
  const output: unknown = JSON.parse(report.stdout);
  expect(output).toMatchObject({
    baseSha: base,
    headSha: head,
    protectedPaths: ['AGENTS.md', 'tooling/control-changes.ts'],
    mergeAuthorized: false,
  });
  const invalid = spawnSync(
    process.execPath,
    [join(extracted, 'control-report.ts')],
    { ...options, env: { ...options.env, HEAD_SHA: 'd'.repeat(40) } },
  );
  expect(invalid.status).not.toBe(0);
});
