import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectInstalledWindow } from './windows-installed-window.ts';
import { runNativeProcess } from './native-process.ts';
import { hashTree } from './native-package.ts';

const repository = fileURLToPath(new URL('..', import.meta.url));
if (process.platform !== 'win32' || process.arch !== 'x64')
  throw new Error('The real installer proof requires Windows x64');
const requested = process.argv[2];
if (process.argv.length > 3 || (requested && !isAbsolute(requested)))
  throw new Error('Expected at most one absolute new evidence directory');
const evidence =
  requested ??
  join(
    tmpdir(),
    'AriadneInstallerProof',
    new Date().toISOString().replaceAll(':', '-'),
  );
const evidenceFromRepository = relative(resolve(repository), resolve(evidence));
if (
  !evidenceFromRepository.startsWith('..') &&
  !isAbsolute(evidenceFromRepository)
)
  throw new Error(
    'Installer evidence and disposable user data must be outside the checkout',
  );
await mkdir(dirname(evidence), { recursive: true });
await mkdir(evidence);
const identity = `AriadneInstallerProof${randomBytes(6).toString('hex')}`;
const localAppData = process.env.LOCALAPPDATA;
if (!localAppData || !isAbsolute(localAppData))
  throw new Error('LOCALAPPDATA is unavailable');
const installRoot = join(localAppData, identity);
const profile = join(evidence, 'external user data é');
const cwd = join(evidence, 'unrelated working directory é');
await mkdir(profile);
await mkdir(cwd);
const observations: unknown[] = [];
const nativeRelative = 'node_modules/better-sqlite3/prebuilds/win32-x64.node';
const hash = async (path: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
const nativeHash = await hash(join(repository, nativeRelative));
function git(...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', `safe.directory=${repository.replaceAll('\\', '/')}`, ...args],
    { cwd: repository, encoding: 'utf8', timeout: 10_000 },
  ).trim();
}
async function absent(path: string): Promise<void> {
  try {
    await access(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return;
    throw error;
  }
  throw new Error(`Refusing to overwrite a preexisting installation: ${path}`);
}
async function processStep(
  label: string,
  executable: string,
  args: string[],
  directory = cwd,
  timeout = 60_000,
): Promise<void> {
  console.log(`Starting ${label}`);
  const result = await runNativeProcess(executable, args, directory, timeout);
  console.log(`Completed ${label}: exit ${String(result.exitCode)}`);
  await writeFile(
    join(evidence, `${label}-process.json`),
    JSON.stringify(result, null, 2) + '\n',
    { flag: 'wx' },
  );
  assert.equal(result.timedOut, false, `${label} timed out`);
  assert.equal(result.exitCode, 0, `${label}: ${result.stderr}`);
}
async function packageVersion(version: string): Promise<string> {
  const output = join(evidence, `forge-${version}`);
  process.env.ARIADNE_INSTALLER_IDENTITY = identity;
  process.env.ARIADNE_INSTALLER_VERSION = version;
  process.env.ARIADNE_INSTALLER_OUTPUT = output;
  try {
    await processStep(
      `make-${version}`,
      process.execPath,
      [
        join(
          repository,
          'node_modules/@electron-forge/cli/dist/electron-forge.js',
        ),
        'make',
        '--platform=win32',
        '--arch=x64',
      ],
      repository,
      600_000,
    );
  } finally {
    delete process.env.ARIADNE_INSTALLER_IDENTITY;
    delete process.env.ARIADNE_INSTALLER_VERSION;
    delete process.env.ARIADNE_INSTALLER_OUTPUT;
  }
  const entries = await readdir(join(output, 'make/squirrel.windows/x64'));
  const name = `${identity}-${version}-Setup.exe`;
  assert.ok(
    entries.includes(name),
    'Forge did not produce the expected Setup executable',
  );
  await writeFile(
    join(evidence, `artifacts-${version}.json`),
    JSON.stringify(await hashTree(output), null, 2) + '\n',
  );
  return join(output, 'make/squirrel.windows/x64', name);
}
async function probe(
  version: string,
  phase: 'create' | 'reopen',
  ordinal: number,
): Promise<void> {
  const executable = join(installRoot, `app-${version}`, `${identity}.exe`);
  await processStep(`native-${version}-${String(ordinal)}`, executable, [
    '--ariadne-native-probe',
    phase,
    profile,
  ]);
  const reportPath = join(profile, `${phase}.json`);
  const report: unknown = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.ok(report && typeof report === 'object');
  const value = report as Record<string, unknown>;
  assert.equal(value.packaged, true);
  assert.equal(value.executable, executable);
  assert.equal(
    value.appPath,
    join(installRoot, `app-${version}`, 'resources/app.asar'),
  );
  // Electron's virtual ASAR path may be reported; both map to the verified unpacked bytes.
  assert.ok(
    value.nativePath ===
      join(
        installRoot,
        `app-${version}`,
        'resources/app.asar',
        nativeRelative,
      ) ||
      value.nativePath ===
        join(
          installRoot,
          `app-${version}`,
          'resources/app.asar.unpacked',
          nativeRelative,
        ),
  );
  assert.equal(value.nativeSha256, nativeHash);
  assert.equal(value.databasePath, join(profile, 'native-probe.sqlite'));
  assert.equal(value.integrityCheck, 'ok');
  assert.equal(value.schemaVersion, 1);
  await rename(
    reportPath,
    join(evidence, `native-${version}-${String(ordinal)}.json`),
  );
  observations.push(report);
}
async function launch(version: string, ordinal: number): Promise<void> {
  observations.push(
    await inspectInstalledWindow({
      executable: join(installRoot, `app-${version}`, `${identity}.exe`),
      profile,
      cwd,
      version,
      evidence,
      label: `window-${version}-${String(ordinal)}`,
    }),
  );
}
await writeFile(
  join(evidence, 'candidate.json'),
  JSON.stringify(
    {
      head: git('rev-parse', 'HEAD'),
      tree: git('rev-parse', 'HEAD^{tree}'),
      status: git('status', '--porcelain'),
      lockSha256: await hash(join(repository, 'package-lock.json')),
      host: process.versions,
      identity,
      installRoot,
      profile,
      nativeHash,
    },
    null,
    2,
  ) + '\n',
);
try {
  await absent(installRoot);
  const setup1 = await packageVersion('0.0.1');
  const setup2 = await packageVersion('0.0.2');
  await absent(installRoot); // Squirrel full Setup can remove its destination: check immediately before install.
  await processStep('install-0.0.1', setup1, ['--silent'], cwd, 180_000);
  const updaterHash = await hash(join(installRoot, 'Update.exe'));
  const executable1 = join(installRoot, 'app-0.0.1', `${identity}.exe`);
  const executable1Hash = await hash(executable1);
  await probe('0.0.1', 'create', 1);
  const resources = join(profile, 'resources');
  await mkdir(resources);
  const resource = join(resources, 'synthetic-original.txt');
  await writeFile(
    resource,
    'Synthetic immutable resource original. No personal content.\n',
    { flag: 'wx' },
  );
  await launch('0.0.1', 1);
  await launch('0.0.1', 2);
  await probe('0.0.1', 'reopen', 2);
  const retained = {
    database: await hash(join(profile, 'native-probe.sqlite')),
    resource: await hash(resource),
  };
  assert.equal(
    await hash(join(installRoot, 'Update.exe')),
    updaterHash,
    'Owned updater changed before replacement',
  );
  assert.equal(
    await hash(executable1),
    executable1Hash,
    'Owned installation changed before replacement',
  );
  await processStep('replace-0.0.2', setup2, ['--silent'], cwd, 180_000);
  assert.equal(
    await hash(join(profile, 'native-probe.sqlite')),
    retained.database,
    'Replacement changed the external SQLite file',
  );
  assert.equal(
    await hash(resource),
    retained.resource,
    'Replacement changed the original resource',
  );
  await probe('0.0.2', 'reopen', 3);
  await launch('0.0.2', 1);
  await launch('0.0.2', 2);
  await probe('0.0.2', 'reopen', 4);
  assert.equal(await hash(resource), retained.resource);
  await processStep(
    'uninstall',
    join(installRoot, 'Update.exe'),
    ['--uninstall', '--silent'],
    cwd,
    180_000,
  );
  assert.equal(
    await hash(join(profile, 'native-probe.sqlite')),
    retained.database,
  );
  assert.equal(await hash(resource), retained.resource);
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify(
      {
        status: 'passed',
        identity,
        retained,
        observations,
        limits:
          'Unsigned per-user x64 installer; local Setup replacement, not automatic updates; synthetic external persistence fixture, not product data schema.',
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `Real Windows installer and replacement proof passed: ${evidence}`,
  );
} catch (error) {
  await writeFile(
    join(evidence, 'result.json'),
    JSON.stringify(
      {
        status: 'failed',
        error: String(error),
        identity,
        installRoot,
        observations,
      },
      null,
      2,
    ) + '\n',
  );
  throw error;
}
