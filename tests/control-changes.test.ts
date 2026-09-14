import { expect, it } from 'vitest';
import {
  assertNoControlChanges,
  changedPaths,
  isControlPath,
} from '../tooling/control-changes.ts';

it.each([
  '.github/workflows/quality.yml',
  'tooling/aggregate.ts',
  'verification/gates.test.ts',
  'tests/new.test.ts',
  'src/AGENTS.md',
  'AGENTS.md',
  'docs/automation/policy.proposed.json',
  'docs/quality/QUALITY.md',
  'package-lock.json',
  'tsconfig.json',
  'vitest.config.ts',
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
    ]);
  }).not.toThrow();
});
it('rejects malformed revisions before invoking git', () => {
  expect(() => changedPaths('--help', 'a'.repeat(40))).toThrow(
    'full commit SHA',
  );
  expect(() => changedPaths('a'.repeat(40), '')).toThrow('full commit SHA');
});
