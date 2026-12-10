// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSlowWatch,
  slowestScript,
  timeOpen,
  watchSlowWindow,
  type SlowWatch,
} from './slow-window.ts';

let time: number;
let call: ReturnType<typeof vi.fn>;
let watch: SlowWatch;

beforeEach(() => {
  vi.useFakeTimers();
  time = 1000;
  call = vi.fn(() => Promise.resolve({}));
  document.body.replaceChildren(document.createElement('main'));
  watch = createSlowWatch({ call } as never, {
    now: () => time,
    afterPaint: (then) => then(),
  });
});
afterEach(() => {
  watch.stop();
  vi.useRealTimers();
});

/** What the window sent to the log, as [message, details]. */
const recorded = () =>
  call.mock.calls.map((args: unknown[]) => {
    const entry = args[1] as {
      kind: string;
      source: string;
      message: string;
      details: Record<string, string>;
    };
    expect(args[0]).toBe('diagnostics.record');
    expect([entry.kind, entry.source]).toEqual(['slow', 'window']);
    return [entry.message, entry.details];
  });

describe('slow views', () => {
  it('logs a view that took over 300 ms to open, naming it and its time', async () => {
    const opened = watch.opening('Tasks', 'tasks');
    let loaded!: () => void;
    const work = new Promise<void>((resolve) => (loaded = resolve));
    opened.done(work);
    time += 420;
    loaded();
    await vi.runAllTimersAsync();
    expect(recorded()).toEqual([
      ['Opening Tasks took 420 ms', { view: 'tasks', ms: '420' }],
    ]);
  });

  it('logs nothing for a quick open, or for an open another one replaced', () => {
    watch.opening('Home', 'home').done();
    const replaced = watch.opening('Agent runs', 'runs');
    watch.opening('Tasks', 'tasks');
    time += 900;
    replaced.done();
    expect(call).not.toHaveBeenCalled();
  });

  it('times an open that failed too', async () => {
    const opened = watch.opening('Agent runs', 'runs');
    time += 500;
    opened.done(Promise.reject(new Error('offline')));
    await vi.runAllTimersAsync();
    expect(recorded()[0]?.[0]).toBe('Opening Agent runs took 500 ms');
  });
});

describe('timeOpen', () => {
  it("times what it opens through the main window's watch", async () => {
    const started = watchSlowWindow({ call } as never, {
      now: () => time,
      afterPaint: (then) => then(),
    });
    const shown = timeOpen('Tasks', 'tasks', () => {
      time += 350;
      return Promise.resolve('shown');
    });
    expect(await shown).toBe('shown');
    await vi.runAllTimersAsync();
    started.stop();
    expect(recorded()).toEqual([
      ['Opening Tasks took 350 ms', { view: 'tasks', ms: '350' }],
    ]);
  });
});

describe('long frames', () => {
  it('adds up long frames while typing into one entry, in the view that shows', async () => {
    document.querySelector('main')!.dataset.view = 'tasks';
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    watch.frame({ startTime: 990, duration: 80 });
    watch.frame({
      startTime: 1200,
      duration: 180,
      scripts: [
        {
          duration: 150,
          invokerType: 'event-listener',
          sourceFunctionName: 'redraw',
          sourceURL: 'file:///C:/Users/someone/Ariadne/renderer.js?v=2#x',
        },
      ],
    });
    // Short enough for a keystroke's budget: not logged.
    watch.frame({ startTime: 1300, duration: 40 });
    expect(call).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(recorded()).toEqual([
      [
        '2 long frames while typing in the tasks view, longest 180 ms',
        {
          view: 'tasks',
          activity: 'typing',
          frames: '2',
          'longest ms': '180',
          'slowest script': 'redraw in renderer.js, 150 ms',
        },
      ],
    ]);
  });

  it('logs scrolling frames over 100 ms in a page, and ignores frames with no input', async () => {
    watch.frame({ startTime: 1000, duration: 400 });
    // A scroll the app made itself is not the user scrolling.
    document.dispatchEvent(new Event('scroll'));
    watch.frame({ startTime: 1050, duration: 300 });
    window.dispatchEvent(new WheelEvent('wheel'));
    watch.frame({ startTime: 1100, duration: 90 });
    watch.frame({ startTime: 1150, duration: 130 });
    time += 5000;
    watch.frame({ startTime: 6000, duration: 300 });
    watch.stop();
    expect(recorded().map(([message]) => message)).toEqual([
      '1 long frame while scrolling in a page, longest 130 ms',
    ]);
    await vi.runAllTimersAsync();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('counts a frame reported after later keys, and leaves shortcuts out', async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    time = 1150;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    // Chromium reports the frame from 1010 to 1100 only now.
    watch.frame({ startTime: 1010, duration: 90 });
    time = 5000;
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', ctrlKey: true }),
    );
    watch.frame({ startTime: 5010, duration: 400 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(recorded().map(([message]) => message)).toEqual([
      '1 long frame while typing in a page, longest 90 ms',
    ]);
  });

  it('logs the frames being added up when the window goes', () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    watch.frame({ startTime: 1000, duration: 70 });
    window.dispatchEvent(new Event('pagehide'));
    expect(recorded()).toHaveLength(1);
  });

  it('names the slowest script without its folder', () => {
    expect(slowestScript({ startTime: 0, duration: 60 })).toBeUndefined();
    expect(
      slowestScript({
        startTime: 0,
        duration: 60,
        scripts: [
          { duration: 10, sourceFunctionName: 'quick' },
          {
            duration: 50,
            invokerType: 'user-callback',
            sourceURL: 'data:text/javascript,secret',
          },
        ],
      }),
    ).toBe('user-callback, 50 ms');
  });
});
