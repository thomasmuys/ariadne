import { defineConfig } from 'vitest/config';
export default defineConfig({ test: {
  include: ['verification/fixtures/coverage/sample.test.ts'],
  coverage: {
    provider: 'v8',
    include: ['verification/fixtures/coverage/covered.ts', 'verification/fixtures/coverage/never-imported.ts'],
    reporter: ['json-summary'],
    reportsDirectory: 'coverage/verification',
  },
} });
