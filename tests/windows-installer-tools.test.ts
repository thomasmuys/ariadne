import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { prepareInstallerTools } from '../tooling/windows-installer-tools.ts';

const temporary: string[] = [];
afterEach(async () => {
  for (const path of temporary.splice(0)) {
    if (!resolve(path).startsWith(resolve(tmpdir()) + sep))
      throw new Error('Unexpected temporary path');
    await rm(path, { recursive: true, force: true });
  }
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'ariadne-installer-tools-'));
  temporary.push(root);
  const source = join(root, 'source');
  await mkdir(source);
  for (const name of [
    'Squirrel.exe',
    'Setup.exe',
    'nuget.exe',
    '7z-x64.exe',
    '7z-x64.dll',
    '7z-arm64.exe',
  ])
    await writeFile(join(source, name), `locked fixture ${name}`);
  return { source, destination: join(root, 'generated/vendor') };
}
it('copies and hashes shipped vendor tools, selects x64 without executing scripts, and validates reuse', async () => {
  const { source, destination } = await fixture();
  await prepareInstallerTools(source, destination, 'win32', 'x64');
  expect(await readFile(join(destination, '7z.exe'), 'utf8')).toBe(
    'locked fixture 7z-x64.exe',
  );
  expect(await readFile(join(destination, '7z.dll'), 'utf8')).toBe(
    'locked fixture 7z-x64.dll',
  );
  await prepareInstallerTools(source, destination, 'win32', 'x64');
  await writeFile(
    join(destination, 'Squirrel-Releasify.log'),
    'prior make log',
  );
  await prepareInstallerTools(source, destination, 'win32', 'x64');
  expect(
    await readFile(join(destination, 'Squirrel-Releasify.log'), 'utf8'),
  ).toBe('prior make log');
  await writeFile(join(destination, 'Squirrel.exe'), 'unexpected changed tool');
  await expect(
    prepareInstallerTools(source, destination, 'win32', 'x64'),
  ).rejects.toThrow('differs');
  expect(await readFile(join(destination, 'Squirrel.exe'), 'utf8')).toBe(
    'unexpected changed tool',
  );
});
it('rejects unexpected output even when a legitimate Squirrel log is present', async () => {
  const { source, destination } = await fixture();
  await prepareInstallerTools(source, destination, 'win32', 'x64');
  await writeFile(
    join(destination, 'Squirrel-Releasify.log'),
    'prior make log',
  );
  await writeFile(join(destination, 'unexpected.log'), 'not an allowed output');
  await expect(
    prepareInstallerTools(source, destination, 'win32', 'x64'),
  ).rejects.toThrow('differs');
  expect(await readFile(join(destination, 'unexpected.log'), 'utf8')).toBe(
    'not an allowed output',
  );
});
it('rejects unsupported hosts and missing locked tools before creating output', async () => {
  const { source, destination } = await fixture();
  await expect(
    prepareInstallerTools(source, destination, 'linux', 'x64'),
  ).rejects.toThrow('Windows x64');
  await expect(
    prepareInstallerTools(source, destination, 'win32', 'arm64'),
  ).rejects.toThrow('Windows x64');
  await rm(join(source, '7z-x64.dll'));
  await expect(
    prepareInstallerTools(source, destination, 'win32', 'x64'),
  ).rejects.toThrow('Missing locked');
  await expect(readFile(join(destination, 'Squirrel.exe'))).rejects.toThrow(
    'ENOENT',
  );
});
