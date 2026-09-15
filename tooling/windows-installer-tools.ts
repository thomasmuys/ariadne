import { copyFile, mkdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { hashTree } from './native-package.ts';
import type { ArtifactHash } from './native-package.ts';

/** Select only the shipped Windows x64 tools; never run dependency lifecycle scripts. */
export async function prepareInstallerTools(
  source: string,
  destination: string,
  platform: string = process.platform,
  architecture: string = process.arch,
): Promise<void> {
  if (platform !== 'win32' || architecture !== 'x64')
    throw new Error('Installer tools require a Windows x64 host');
  const original = await hashTree(source);
  const required = [
    'Squirrel.exe',
    'Setup.exe',
    'nuget.exe',
    '7z-x64.exe',
    '7z-x64.dll',
  ];
  for (const path of required) {
    if (!original.some((file) => file.path === path))
      throw new Error(`Missing locked installer tool: ${path}`);
  }
  const aliases: ArtifactHash[] = original
    .filter((file) => file.path === '7z-x64.exe' || file.path === '7z-x64.dll')
    .map((file) => ({ ...file, path: file.path.replace('-x64', '') }));
  const expected = [...original, ...aliases].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  await mkdir(dirname(destination), { recursive: true });
  let exists = false;
  try {
    await mkdir(destination);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      exists = true;
    else throw error;
  }
  if (!exists) {
    for (const file of original) {
      await mkdir(dirname(join(destination, file.path)), { recursive: true });
      await copyFile(
        join(source, file.path),
        join(destination, file.path),
        constants.COPYFILE_EXCL,
      );
    }
    for (const file of aliases)
      await copyFile(
        join(source, file.path.replace('7z.', '7z-x64.')),
        join(destination, file.path),
        constants.COPYFILE_EXCL,
      );
  }
  // Releasify writes this regular log alongside its binaries. Keep the evidence,
  // but compare every tool and reject every other unexpected output on reuse.
  const actual = (await hashTree(destination))
    .filter((file) => file.path !== 'Squirrel-Releasify.log')
    .sort((a, b) => a.path.localeCompare(b.path));
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(
      'Installer tool output differs from the locked shipped binaries; preserved for diagnosis',
    );
}
