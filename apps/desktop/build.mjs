// Bundles the Electron main process, preload and renderer into out/.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';

const out = 'out';
mkdirSync(out, { recursive: true });

await Promise.all([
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
]);

for (const file of ['index.html', 'styles.css']) {
  copyFileSync(`src/renderer/${file}`, `${out}/${file}`);
}
