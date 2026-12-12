import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticePause } from './pause.ts';
import {
  parsePause,
  pauseChoiceLabel,
  pauseEnd,
  type PauseState,
} from './pause-rules.ts';

/** A local time on Thursday 10 December 2026. */
const at = (hours: number, minutes = 0) =>
  new Date(2026, 11, 10, hours, minutes);

describe('pauseEnd', () => {
  it('ends an hour later, the next 08:00, or never', () => {
    expect(pauseEnd('hour', at(14, 30))).toEqual(at(15, 30));
    expect(pauseEnd('morning', at(14, 30))).toEqual(new Date(2026, 11, 11, 8));
    expect(pauseEnd('morning', at(1))).toEqual(at(8));
    expect(pauseEnd('manual', at(14))).toBeNull();
  });

  it('names the morning as it will end', () => {
    expect(pauseChoiceLabel('morning', at(14))).toBe('Until tomorrow 08:00');
    expect(pauseChoiceLabel('morning', at(6))).toBe('Until 08:00');
  });
});

describe('parsePause', () => {
  it('reads what it stored and refuses anything else', () => {
    expect(parsePause({ until: null })).toEqual({ paused: true, until: null });
    expect(parsePause({ until: '2026-12-10T15:00:00Z' })).toEqual({
      paused: true,
      until: '2026-12-10T15:00:00.000Z',
    });
    expect(parsePause({})).toBeUndefined();
    expect(parsePause({ until: 'soon' })).toBeUndefined();
    expect(parsePause('paused')).toBeUndefined();
  });
});

describe('NoticePause', () => {
  let file: string;
  let now: Date;
  let heard: [PauseState, boolean][];
  const make = () =>
    new NoticePause({
      file,
      now: () => now,
      onChange: (state, ended) => heard.push([state, ended]),
    });

  beforeEach(() => {
    vi.useFakeTimers();
    file = join(
      mkdtempSync(join(tmpdir(), 'pause-')),
      'notification-pause.json',
    );
    now = at(14);
    vi.setSystemTime(now);
    heard = [];
  });
  afterEach(() => vi.useRealTimers());

  it('ends a timed pause when its time comes, and says it ended', () => {
    const pause = make();
    pause.pause('hour');
    expect(pause.state).toEqual({ paused: true, until: at(15).toISOString() });
    now = at(15);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(pause.paused).toBe(false);
    expect(heard.map(([, ended]) => ended)).toEqual([false, true]);
    pause.close();
  });

  it('keeps a pause across a restart, unless it ran out meanwhile', () => {
    make().pause('manual');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ until: null });
    expect(make().state).toEqual({ paused: true, until: null });
    writeFileSync(file, JSON.stringify({ until: at(13).toISOString() }));
    expect(make().paused).toBe(false);
  });

  it('resumes at once, and only once', () => {
    const pause = make();
    pause.pause('morning');
    pause.resume();
    pause.resume();
    expect(pause.paused).toBe(false);
    expect(heard.map(([state, ended]) => [state.paused, ended])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});
