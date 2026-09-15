import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseNativeProbeCommand } from '../src/desktop/native-probe.ts';
import { hashTree, packageNativeProof } from '../tooling/native-package.ts';
import { runNativeProcess } from '../tooling/native-process.ts';

const directories: string[] = [];
async function temporaryDirectory() {
  const path = await mkdtemp(join(tmpdir(), 'ariadne-package-test-'));
  directories.push(path);
  return path;
}
afterEach(async () => {
  for (const path of directories.splice(0)) {
    if (!resolve(path).startsWith(resolve(tmpdir()) + sep))
      throw new Error('Unexpected temporary path');
    await rm(path, { recursive: true, force: true });
  }
});

it('allows only fixed native probe phases and an explicit absolute directory', () => {
  expect(parseNativeProbeCommand(['electron', 'entry'])).toBeNull();
  const path = resolve(tmpdir(), 'native probe é');
  expect(
    parseNativeProbeCommand([
      'entry',
      '--ariadne-native-probe',
      'create',
      path,
    ]),
  ).toEqual({ phase: 'create', directory: path });
  for (const tail of [
    [],
    ['unknown', path],
    ['create', 'relative'],
    ['create', path, 'extra'],
  ]) {
    expect(() =>
      parseNativeProbeCommand(['--ariadne-native-probe', ...tail]),
    ).toThrow('Expected');
  }
  expect(() =>
    parseNativeProbeCommand(['--ariadne-native-probe=ignored']),
  ).toThrow();
});

it('packages only explicit application inputs, retains hashes, and refuses overwrite', async () => {
  const root = await temporaryDirectory();
  const source = join(root, 'source');
  const inputs = [
    'dist/desktop/main.cjs',
    'dist/preload/index.cjs',
    'dist/renderer/index.html',
    'fixtures/native-sqlite/baseline/meta/_journal.json',
    'node_modules/electron/dist/electron.exe',
    'node_modules/electron/dist/resources/default_app.asar',
    'node_modules/better-sqlite3/prebuilds/win32-x64.node',
    'node_modules/drizzle-orm/index.cjs',
    'node_modules/node-addon-api/index.js',
    'private-do-not-package.txt',
  ];
  for (const path of inputs) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), path);
  }
  const output = join(root, 'package');
  const executable = await packageNativeProof(source, output);
  expect(await readFile(executable, 'utf8')).toBe(
    'node_modules/electron/dist/electron.exe',
  );
  const manifest = await hashTree(output);
  expect(manifest.map((file) => file.path)).not.toContain(
    'private-do-not-package.txt',
  );
  const nativeArtifact = manifest.find(
    (file) =>
      file.path ===
      'resources/app/node_modules/better-sqlite3/prebuilds/win32-x64.node',
  );
  expect(nativeArtifact?.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(
    JSON.parse(
      await readFile(join(output, 'resources/app/package.json'), 'utf8'),
    ),
  ).toHaveProperty('main', 'dist/desktop/main.cjs');
  await expect(packageNativeProof(source, output)).rejects.toThrow('EEXIST');
  expect(await hashTree(output)).toEqual(manifest);
});

it('fails packaging when required native input is absent and preserves diagnosis', async () => {
  const root = await temporaryDirectory();
  const output = join(root, 'incomplete');
  await expect(packageNativeProof(root, output)).rejects.toThrow();
  await expect(packageNativeProof(root, output)).rejects.toThrow('EEXIST');
});

it('records successful and failed owned child processes', async () => {
  const cwd = await temporaryDirectory();
  expect(
    await runNativeProcess(
      process.execPath,
      ['-e', 'console.log("native-test")'],
      cwd,
    ),
  ).toMatchObject({ exitCode: 0, timedOut: false, stdout: 'native-test\n' });
  expect(
    await runNativeProcess(
      process.execPath,
      ['-e', 'console.error("expected failure");process.exit(7)'],
      cwd,
    ),
  ).toMatchObject({
    exitCode: 7,
    timedOut: false,
    stderr: 'expected failure\n',
  });
});

it('terminates its own hung process after a bounded deadline', async () => {
  const cwd = await temporaryDirectory();
  const result = await runNativeProcess(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    cwd,
    100,
  );
  expect(result.timedOut).toBe(true);
  expect(result.exitCode).not.toBe(0);
}, 10_000);
