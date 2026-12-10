import type { RunEvent } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { RunEvents } from './run-events.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

function note(id: number): RunEvent {
  return {
    id,
    runId: RUN,
    at: '2026-12-09T10:00:00.000Z',
    kind: 'note',
    text: `n${id}`,
  };
}

describe('RunEvents', () => {
  it('takes each event once, in order, though ids skip numbers', () => {
    const events = new RunEvents();
    expect(events.take([note(7), note(3)]).map((e) => e.id)).toEqual([3, 7]);
    expect(events.take([note(7)])).toEqual([]);
    expect(events.take([note(12), note(5)]).map((e) => e.id)).toEqual([12]);
    expect(events.last).toBe(12);
  });

  it('takes older events before the first one, once each', () => {
    const events = new RunEvents();
    expect(events.first).toBeUndefined();
    events.take([note(20), note(30)]);
    expect(events.first).toBe(20);
    expect(
      events.takeOlder([note(15), note(4), note(20)]).map((e) => e.id),
    ).toEqual([4, 15]);
    expect(events.takeOlder([note(15)])).toEqual([]);
    expect(events.first).toBe(4);
    expect(events.last).toBe(30);
  });

  it('keeps a file written once as written', () => {
    const events = new RunEvents();
    events.takeFiles([{ path: 'b.ts', change: 'written', at: '1' }]);
    events.takeFiles([
      { path: 'b.ts', change: 'edited', at: '2' },
      { path: 'a.ts', change: 'edited', at: '2' },
    ]);
    expect(events.files).toEqual([
      { path: 'a.ts', change: 'edited', at: '2' },
      { path: 'b.ts', change: 'written', at: '2' },
    ]);
  });
});
