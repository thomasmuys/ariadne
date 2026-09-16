import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const preload = mode === 'preload';
  const worker = mode === 'worker';
  return {
    // The Node-only adapter resolves its pinned runtime dependency beside this CJS bundle.
    define: { 'import.meta.url': '__filename' },
    build: {
      target: 'node24',
      outDir: `dist/${preload ? 'preload' : worker ? 'service' : 'desktop'}`,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: resolve(
          `src/${preload ? 'preload/index' : worker ? 'service/worker' : 'desktop/main'}.ts`,
        ),
        formats: ['cjs'],
        fileName: () => `${preload ? 'index' : worker ? 'worker' : 'main'}.cjs`,
      },
      rollupOptions: {
        external: [
          'electron',
          /^better-sqlite3(?:\/|$)/,
          /^drizzle-orm(?:\/|$)/,
          ...builtinModules,
          ...builtinModules.map((name) => `node:${name}`),
        ],
      },
    },
  };
});
