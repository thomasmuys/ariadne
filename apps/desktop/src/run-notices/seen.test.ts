import { describe, expect, it } from 'vitest';
import { parseRunSeen } from './seen.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

describe('parseRunSeen', () => {
  it('takes a run id', () => {
    expect(parseRunSeen({ runId: RUN, extra: ['q1'] })).toEqual({
      runId: RUN,
    });
  });

  it('refuses anything else', () => {
    expect(parseRunSeen(null)).toBeUndefined();
    expect(parseRunSeen('run')).toBeUndefined();
    expect(parseRunSeen({ runId: 'nope' })).toBeUndefined();
  });
});
