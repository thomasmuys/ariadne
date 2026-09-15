import { fileURLToPath } from 'node:url';

export default {
  test: {
    pool: 'forks',
    include: ['lifecycle.test.ts', 'around-all.test.ts', 'success.test.ts'].map((name) => fileURLToPath(new URL(name, import.meta.url)).replaceAll('\\', '/')),
    maxWorkers: 1,
  },
};
