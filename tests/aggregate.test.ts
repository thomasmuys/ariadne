import { describe, expect, it } from 'vitest';
import { assertRequiredChecks } from '../tooling/aggregate.ts';

const passing = {
  quality: { result: 'success' },
  controls: { result: 'success' },
};
describe('required CI aggregation', () => {
  it('accepts exactly the complete successful job set', () => {
    expect(() => {
      assertRequiredChecks(passing);
    }).not.toThrow();
  });
  it.each([
    'failure',
    'cancelled',
    'skipped',
    'timed_out',
    'neutral',
    '',
    'unknown',
  ])('rejects %s in either required job', (result) => {
    for (const name of ['quality', 'controls']) {
      expect(() => {
        assertRequiredChecks({ ...passing, [name]: { result } });
      }).toThrow();
    }
  });
  it.each([
    null,
    [],
    'success',
    {},
    { quality: { result: 'success' } },
    { ...passing, extra: { result: 'success' } },
    { quality: null, controls: passing.controls },
    { quality: {}, controls: passing.controls },
    { quality: 'success', controls: passing.controls },
  ])('rejects incomplete or malformed evidence: %j', (value) => {
    expect(() => {
      assertRequiredChecks(value);
    }).toThrow();
  });
});
