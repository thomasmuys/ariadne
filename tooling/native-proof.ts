import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashTree, packageNativeProof } from './native-package.ts';
import { runNativeProcess } from './native-process.ts';

const repository = fileURLToPath(new URL('..', import.meta.url));
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('The packaged native feasibility proof requires Windows x64');
const requested = process.argv[2];
if (process.argv.length > 3 || (requested && !isAbsolute(requested)))
  throw new Error('Expected at most one absolute evidence directory');
const evidence =
  requested ??
  join(
    tmpdir(),
    'AriadneNativeProof',
    new Date().toISOString().replaceAll(':', '-'),
  );
await mkdir(dirname(evidence), { recursive: true });
await mkdir(evidence);

function git(...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', `safe.directory=${repository.replaceAll('\\', '/')}`, ...args],
    { cwd: repository, encoding: 'utf8', timeout: 10_000 },
  ).trim();
}

const nativeRelative = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
const nativeHash = createHash('sha256')
  .update(await readFile(join(repository, nativeRelative)))
  .digest('hex');
const observations: unknown[] = [];
await writeFile(
  join(evidence, 'candidate.json'),
  JSON.stringify(
    {
      head: git('rev-parse', 'HEAD'),
      tree: git('rev-parse', 'HEAD^{tree}'),
      status: git('status', '--porcelain'),
      lockSha256: createHash('sha256')
        .update(await readFile(join(repository, 'package-lock.json')))
        .digest('hex'),
      host: process.versions,
      nativeHash,
    },
    null,
    2,
  ) + '\n',
);
const unrelatedCwd = join(evidence, 'unrelated working directory é');
await mkdir(unrelatedCwd);

try {
  const packageDirectory = join(evidence, 'Windows package é');
  const packagedExecutable = await packageNativeProof(
    repository,
    packageDirectory,
  );
  await writeFile(
    join(evidence, 'package-manifest.json'),
    JSON.stringify(await hashTree(packageDirectory), null, 2) + '\n',
  );
  for (const mode of ['development', 'packaged'] as const) {
    const directory = join(evidence, `${mode} database é`);
    await mkdir(directory);
    const packaged = mode === 'packaged';
    const executable = packaged
      ? packagedExecutable
      : join(repository, 'node_modules/electron/dist/electron.exe');
    const expectedNative = join(
      packaged ? join(packageDirectory, 'resources/app') : repository,
      nativeRelative,
    );
    const phases = ['create', 'reopen', 'fail', 'recover', 'reopen'] as const;
    for (const [index, phase] of phases.entries()) {
      const args = [
        ...(packaged ? [] : [join(repository, 'dist/desktop/main.cjs')]),
        '--ariadne-native-probe',
        phase,
        directory,
      ];
      const processResult = await runNativeProcess(
        executable,
        args,
        unrelatedCwd,
      );
      await writeFile(
        join(evidence, `${mode}-${String(index)}-${phase}-process.json`),
        JSON.stringify(processResult, null, 2) + '\n',
      );
      assert.equal(processResult.timedOut, false, `${mode}/${phase} timed out`);
      assert.equal(
        processResult.exitCode,
        0,
        `${mode}/${phase}: ${processResult.stderr}`,
      );
      const report: unknown = JSON.parse(
        await readFile(join(directory, `${phase}.json`), 'utf8'),
      );
      await rename(
        join(directory, `${phase}.json`),
        join(directory, `${String(index)}-${phase}.json`),
      );
      assert.ok(report && typeof report === 'object');
      const value = report as Record<string, unknown>;
      assert.equal(value.packaged, packaged);
      assert.equal(value.executable, executable);
      assert.equal(
        value.appPath,
        packaged
          ? join(packageDirectory, 'resources/app')
          : join(repository, 'dist/desktop'),
      );
      assert.equal(value.nativePath, expectedNative);
      assert.equal(value.nativeSha256, nativeHash);
      assert.equal(value.databasePath, join(directory, 'native-probe.sqlite'));
      assert.equal(value.integrityCheck, 'ok');
      assert.equal(value.phase, phase);
      assert.equal(value.schemaVersion, index >= 3 ? 2 : 1);
      assert.equal(value.migrationCount, index >= 3 ? 3 : 1);
      if (phase === 'fail') {
        assert.equal(value.rollbackVerified, true);
        await copyFile(
          join(directory, 'native-probe.sqlite'),
          join(directory, 'failed-migration.sqlite'),
          constants.COPYFILE_EXCL,
        );
      }
      observations.push(report);
    }
  }
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify({ status: 'passed', observations }, null, 2) + '\n',
  );
  console.log(
    `Native development and packaged Windows proof passed: ${evidence}`,
  );
} catch (error) {
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify(
      { status: 'failed', error: String(error), observations },
      null,
      2,
    ) + '\n',
  );
  throw error;
}
