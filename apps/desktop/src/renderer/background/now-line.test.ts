import { describe, expect, it } from 'vitest';
import { nowLine } from './now-line.ts';

const morning = new Date(2026, 11, 11, 8, 12);
const time = morning.toLocaleTimeString(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

describe('nowLine', () => {
  it('says since when, the runs at work and the memory', () => {
    expect(
      nowLine(
        { since: morning.toISOString(), runsWorking: 2, memoryMb: 239.6 },
        new Date(2026, 11, 11, 17, 0),
      ),
    ).toBe(
      `Running since ${time} · 2 agent runs working · about 240 MB of memory`,
    );
  });

  it('counts one run and none in words', () => {
    const one = nowLine(
      { since: morning.toISOString(), runsWorking: 1, memoryMb: null },
      morning,
    );
    expect(one).toBe(`Running since ${time} · 1 agent run working`);
    const none = nowLine(
      { since: morning.toISOString(), runsWorking: 0, memoryMb: null },
      morning,
    );
    expect(none).toContain('no agent runs working');
  });

  it('leaves out what the host cannot say and names the day when it was another', () => {
    const line = nowLine(
      { since: morning.toISOString(), runsWorking: null, memoryMb: null },
      new Date(2026, 11, 12, 9, 0),
    );
    expect(line.startsWith('Running since ')).toBe(true);
    expect(line).toContain(time);
    expect(line).not.toBe(`Running since ${time}`);
    expect(line).not.toContain('·');
  });
});
