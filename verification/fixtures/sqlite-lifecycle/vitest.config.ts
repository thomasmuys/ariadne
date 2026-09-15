import { fileURLToPath } from 'node:url';

export default {
  test: {
    include: [fileURLToPath(new URL('./lifecycle.test.ts', import.meta.url)).replaceAll('\\', '/')],
    maxWorkers: 1,
  },
};
