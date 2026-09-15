import { createHash } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
} from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

export interface ArtifactHash {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export async function hashTree(root: string): Promise<ArtifactHash[]> {
  const files: ArtifactHash[] = [];
  async function visit(path: string): Promise<void> {
    const stat = await lstat(path);
    if (stat.isSymbolicLink())
      throw new Error(`Package input contains a symbolic link: ${path}`);
    if (stat.isDirectory()) {
      for (const name of (await readdir(path)).sort())
        await visit(join(path, name));
    } else if (stat.isFile()) {
      const bytes = await readFile(path);
      files.push({
        path: relative(root, path).replaceAll('\\', '/'),
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    } else throw new Error(`Package input is not a regular file: ${path}`);
  }
  await visit(root);
  return files;
}

/** Minimal unpacked Electron distribution. Forge/installer production remains #10. */
export async function packageNativeProof(
  repository: string,
  destination: string,
): Promise<string> {
  const root = resolve(repository);
  const output = resolve(destination);
  await mkdir(output); // Refuse to replace an existing artifact or diagnostic directory.
  const inputs = [
    'dist',
    'fixtures/native-sqlite',
    'node_modules/better-sqlite3',
    'node_modules/drizzle-orm',
    'node_modules/node-addon-api',
  ];
  const sourceManifest: Record<string, ArtifactHash[]> = {};
  for (const path of ['node_modules/electron/dist', ...inputs])
    sourceManifest[path] = await hashTree(join(root, path));
  for (const path of [
    'dist/desktop/main.cjs',
    'dist/preload/index.cjs',
    'dist/renderer/index.html',
    'node_modules/electron/dist/electron.exe',
    'node_modules/better-sqlite3/prebuilds/win32-x64.node',
  ]) {
    if (!(await lstat(join(root, path))).isFile())
      throw new Error(`Missing package input: ${path}`);
  }
  const electronDistribution = join(root, 'node_modules/electron/dist');
  for (const name of await readdir(electronDistribution)) {
    await cp(join(electronDistribution, name), join(output, name), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  }
  const app = join(output, 'resources/app');
  await mkdir(app);
  for (const path of inputs)
    await cp(join(root, path), join(app, path), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  await writeFile(
    join(app, 'package.json'),
    JSON.stringify(
      {
        name: 'ariadne-native-proof',
        productName: 'Ariadne Native Proof',
        version: '0.0.0',
        private: true,
        main: 'dist/desktop/main.cjs',
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
  const executable = join(output, 'AriadneNativeProof.exe');
  await rename(join(output, 'electron.exe'), executable);
  await writeFile(
    join(output, 'source-manifest.json'),
    JSON.stringify(sourceManifest, null, 2) + '\n',
    { flag: 'wx' },
  );
  return executable;
}
