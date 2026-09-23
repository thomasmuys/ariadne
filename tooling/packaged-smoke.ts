import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { hashTree } from './native-package.ts';
import { inspectInstalledWindow } from './windows-installed-window.ts';
import { runBackgroundSmoke } from './background-acceptance.ts';
import { runNotePreviewSmoke } from './note-preview-smoke.ts';

if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('Packaged smoke requires Windows x64');
const [executable, version] = process.argv.slice(2);
if (
  process.argv.length !== 4 ||
  !executable ||
  !isAbsolute(executable) ||
  !version ||
  !/^\d+\.\d+\.\d+$/.test(version)
)
  throw new Error(
    'Usage: npm run test:packaged -- <absolute packaged exe> <expected version>',
  );
const evidence = await mkdtemp(join(tmpdir(), 'AriadnePackagedSmoke-'));
console.log(`Packaged smoke evidence: ${evidence}`);
const profile = join(evidence, 'synthetic profile é');
const cwd = join(evidence, 'unrelated working directory é');
await mkdir(profile);
await mkdir(cwd);
try {
  const repository = resolve(import.meta.dirname, '..');
  const git = (...args: string[]): string =>
    execFileSync(
      'git',
      ['-c', `safe.directory=${repository.replaceAll('\\', '/')}`, ...args],
      { cwd: repository, encoding: 'utf8', timeout: 10_000 },
    ).trim();
  await writeFile(
    join(evidence, 'candidate.json'),
    JSON.stringify(
      {
        head: git('rev-parse', 'HEAD'),
        status: git('status', '--porcelain'),
        node: process.version,
        executable,
        version,
        profile,
        artifacts: await hashTree(dirname(executable)),
      },
      null,
      2,
    ) + '\n',
  );
  const result = await inspectInstalledWindow({
    executable,
    version,
    profile,
    cwd,
    evidence,
    label: 'packaged',
    smoke: true,
  });
  assert.equal(result.gracefulWindowClose, true);
  // The actual Forge executable must locate and run its packaged worker too.
  await runBackgroundSmoke(executable, null, evidence);
  const note = await runNotePreviewSmoke({
    executable,
    profile,
    cwd,
    evidence,
  });
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify({ status: 'passed', result, note }, null, 2) + '\n',
  );
  console.log(`Packaged smoke passed. Evidence: ${evidence}`);
} catch (error) {
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify(
      { status: 'failed', error: inspect(error, { depth: null }) },
      null,
      2,
    ) + '\n',
  );
  throw error;
}
