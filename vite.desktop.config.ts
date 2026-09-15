import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const preload = mode === 'preload';
  return {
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
          ...builtinModules,
          ...builtinModules.map((name) => `node:${name}`),
        ],
      },
    },
  };
});
