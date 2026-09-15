import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const preload = mode === 'preload';
  return {
    // The Node-only adapter resolves its pinned runtime dependency beside this CJS bundle.
    define: { 'import.meta.url': '__filename' },
    build: {
      target: 'node24',
      outDir: `dist/${preload ? 'preload' : 'desktop'}`,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: resolve(`src/${preload ? 'preload/index' : 'desktop/main'}.ts`),
        formats: ['cjs'],
        fileName: () => `${preload ? 'index' : 'main'}.cjs`,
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
