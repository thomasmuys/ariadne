import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * The tests run in four sets (docs/engineering.md, "Tests"):
 *
 * - `node` and `page`: most files, those that run in Node and those that
 *   draw a page in happy-dom. A worker loads the app's modules once and
 *   reuses them for every file of its set (`isolate: false`): loading them
 *   afresh for each file took longer than most tests. Vitest reuses a worker
 *   only when the next file is of the same set and environment, and runs the
 *   sets in name order, so they are split by environment. `vitest.setup.ts`
 *   puts back what a file may leave behind.
 * - `isolated`: files that mock a module, which works only if nothing loaded
 *   it first. Each runs in a fresh worker, as all tests once did.
 * - `slow`: suites that build a big workspace. `pnpm check` leaves them to
 *   `pnpm check:slow`, which CI runs beside it on every pull request.
 */

const TESTS = ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts'];

const SLOW = [
  'apps/host/src/benchmark/speed.test.ts',
  'apps/host/src/benchmark/seed.test.ts',
  'apps/host/src/benchmark/leak.test.ts',
];

/** Calls that only work when the file has modules of its own. */
const MOCKS_MODULES = /\bvi\.(mock|doMock|unmock|doUnmock|resetModules)\(/;
const DRAWS_PAGE = /^\/\/ @vitest-environment happy-dom$/m;

const isolated: string[] = [];
const page: string[] = [];
// Paths with `/` on every system (Vitest reads `\\` as an escape), from the
// repository whatever folder Vitest starts in. Sorted once at start: in watch
// mode, a file that starts mocking a module needs a restart.
const root = import.meta.dirname;
for (const found of globSync(TESTS, { cwd: root, exclude: SLOW })) {
  const file = found.replaceAll('\\', '/');
  const text = readFileSync(join(root, file), 'utf8');
  if (MOCKS_MODULES.test(text)) isolated.push(file);
  else if (DRAWS_PAGE.test(text)) page.push(file);
}

export default defineConfig({
  // Tests run the development build's renderer (apps/desktop/build.mjs).
  define: { ARIADNE_DEV_BUILD: 'true' },
  test: {
    setupFiles: ['./vitest.setup.ts'],
    // `pnpm check` runs lint and typecheck beside the tests, so a test can
    // take a few times as long as it does alone.
    testTimeout: 15_000,
    unstubEnvs: true,
    unstubGlobals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: TESTS,
          exclude: [...SLOW, ...isolated, ...page],
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'page',
          include: page,
          environment: 'happy-dom',
          isolate: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'isolated',
          include: isolated,
          // Loaded through Vite so a test's Electron stand-in reaches it
          // (browser-tabs/web-store-unpack.test.ts).
          server: { deps: { inline: ['electron-chrome-web-store'] } },
        },
      },
      { extends: true, test: { name: 'slow', include: SLOW } },
    ],
  },
});
