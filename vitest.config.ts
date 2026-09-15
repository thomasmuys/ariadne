import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    pool: 'forks',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'tooling/**/*.ts'],
      exclude: ['**/*.d.ts', '**/*.test.ts'],
      reporter: ['text', 'json', 'json-summary', 'lcov', 'html'],
      reportsDirectory: 'coverage/quality',
      thresholds: {
        'tooling/database-scenarios.ts': {
          lines: 100,
          statements: 100,
          branches: 100,
          functions: 100,
        },
        'tooling/sqlite-fixture.ts': {
          lines: 95,
          statements: 95,
          branches: 90,
          functions: 100,
        },
      },
    },
  },
});
