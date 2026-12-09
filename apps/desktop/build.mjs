// Bundles the Electron main process, preload and renderer into out/.
// With --package, also bundles the host into out/host/ with its migrations and
// the better-sqlite3 binary for this platform, ready for electron-builder.
import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const out = 'out';
const packaging = process.argv.includes('--package');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const builds = [
  build({
    entryPoints: ['src/main.ts'],
    outfile: `${out}/main.js`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // Electron is provided at runtime; the host runs as its own process.
    external: ['electron', '@ariadne/host', 'bufferutil', 'utf-8-validate'],
    banner: {
      js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
    },
  }),
  build({
    entryPoints: ['src/preload.ts'],
    outfile: `${out}/preload.cjs`,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/renderer/renderer.ts'],
    outfile: `${out}/renderer.js`,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
  }),
  build({
    entryPoints: ['src/renderer/capture-main.ts'],
    outfile: `${out}/capture.js`,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
  }),
];

if (packaging) {
  const require = createRequire(import.meta.url);
  const hostMain = require.resolve('@ariadne/host/main');
  const hostRoot = join(dirname(hostMain), '..');
  builds.push(
    build({
      entryPoints: [hostMain],
      outfile: `${out}/host/main.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      // Native module: shipped next to the bundle instead.
      external: ['better-sqlite3', 'bufferutil', 'utf-8-validate'],
      banner: {
        js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
      },
    }),
  );
  cpSync(join(hostRoot, 'drizzle'), `${out}/host/drizzle`, { recursive: true });

  // better-sqlite3 uses Node-API, so the same binary works in Node and Electron.
  const sqliteRoot = dirname(
    createRequire(hostMain).resolve('better-sqlite3/package.json'),
  );
  const target = `${out}/host/node_modules/better-sqlite3`;
  cpSync(join(sqliteRoot, 'lib'), join(target, 'lib'), { recursive: true });
  copyFileSync(join(sqliteRoot, 'package.json'), join(target, 'package.json'));
  copyFileSync(join(sqliteRoot, 'LICENSE'), join(target, 'LICENSE'));
  const binary = `${process.platform}-${process.arch}.node`;
  mkdirSync(join(target, 'prebuilds'), { recursive: true });
  copyFileSync(
    join(sqliteRoot, 'prebuilds', binary),
    join(target, 'prebuilds', binary),
  );
}

await Promise.all(builds);

for (const file of [
  'index.html',
  'styles.css',
  'capture.html',
  'capture.css',
]) {
  copyFileSync(`src/renderer/${file}`, `${out}/${file}`);
}
