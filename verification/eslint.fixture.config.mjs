import { resolve } from 'node:path';
import production from '../eslint.config.mjs';

// Exercise the production rules; only permit this otherwise excluded fixture
// to obtain type information from the default TypeScript project.
export default [
  ...production.filter((config) => !config.ignores),
  {
    files: ['verification/fixtures/lint-error.ts'],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: resolve(import.meta.dirname, '..'),
        projectService: {
          allowDefaultProject: ['verification/fixtures/lint-error.ts'],
        },
      },
    },
  },
];
