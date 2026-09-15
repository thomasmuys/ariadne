import { expect, it } from 'vitest';
import {
  assertNoControlChanges,
  changedPaths,
  isControlPath,
} from '../tooling/control-changes.ts';

it.each([
  '.github/workflows/quality.yml',
  'tooling/aggregate.ts',
  'tooling/aggregate-cli.ts',
  'tooling/check-boundaries.ts',
  'tooling/control-changes.ts',
  'tooling/control-changes-cli.ts',
  'verification/gates.test.ts',
  'verification/vitest.config.ts',
  'verification/eslint.fixture.config.mjs',
  'verification/fixtures/coverage/vitest.config.ts',
  'tests/new.test.ts',
  'src/AGENTS.md',
  'AGENTS.md',
  'docs/automation/policy.proposed.json',
  'docs/quality/QUALITY.md',
  'docs/ideation/2026-09-14/validate-plan.cjs',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'src/renderer/tsconfig.json',
  'src/service/tsconfig.json',
  'src/contracts/tsconfig.json',
  'vitest.config.ts',
  'vite.config.ts',
  'forge.config.cjs',
  'eslint.config.mjs',
  'dependency-cruiser.config.cjs',
  '.node-version',
  '.prettierignore',
  '.npmrc',
  '.gitignore',
])('identifies control path %s', (path) => {
  expect(isControlPath(path)).toBe(true);
  expect(() => {
    assertNoControlChanges([path]);
  }).toThrow('independent review');
});
it('allows ordinary feature code and docs', () => {
  expect(() => {
    assertNoControlChanges([
      'src/modules/writing/domain/note.ts',
      'docs/features/writing.md',
      'README.md',
      'src/renderer/content.json',
      'docs/ideation/2026-09-14/README.md',
      'docs/ideation/2026-09-14/dependency-verification.json',
      'docs/ideation/2026-09-14/execution-plan.json',
      'docs/ideation/2026-09-11/dist/catalog.json',
    ]);
  }).not.toThrow();
});
it('rejects malformed revisions before invoking git', () => {
  expect(() => changedPaths('--help', 'a'.repeat(40))).toThrow(
    'full commit SHA',
  );
  expect(() => changedPaths('a'.repeat(40), '')).toThrow('full commit SHA');
});
