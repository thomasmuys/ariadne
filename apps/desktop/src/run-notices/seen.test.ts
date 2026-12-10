import { describe, expect, it } from 'vitest';
import { parseRunSeen, SeenQuestions } from './seen.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

describe('parseRunSeen', () => {
  it('takes a run id and its questions', () => {
    expect(parseRunSeen({ runId: RUN, questions: ['q1'] })).toEqual({
      runId: RUN,
      questions: ['q1'],
    });
  });

  it('refuses anything else', () => {
    expect(parseRunSeen(null)).toBeUndefined();
    expect(parseRunSeen({ runId: 'nope', questions: [] })).toBeUndefined();
    expect(parseRunSeen({ runId: RUN, questions: [1] })).toBeUndefined();
    expect(
      parseRunSeen({ runId: RUN, questions: ['x'.repeat(101)] }),
    ).toBeUndefined();
    expect(
      parseRunSeen({ runId: RUN, questions: Array<string>(101).fill('q') }),
    ).toBeUndefined();
  });
});

describe('SeenQuestions', () => {
  it('keeps the newest 1,000', () => {
    const seen = new SeenQuestions();
    seen.add(Array.from({ length: 1001 }, (_, i) => `q${i}`));
    expect(seen.has('q0')).toBe(false);
    expect(seen.has('q1')).toBe(true);
    expect(seen.has('q1000')).toBe(true);
    expect(seen.all()).toHaveLength(1000);
  });
});
