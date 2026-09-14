import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['verification/gates.test.ts'],
    testTimeout: 60000,
    fileParallelism: false,
  },
});
