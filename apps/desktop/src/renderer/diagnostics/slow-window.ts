import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswer } from '../latest-answer.ts';

type SlowApi = Pick<AriadneBridge, 'call'>;

/** A view that takes longer than this to open is logged as slow. */
export const SLOW_VIEW_MS = 300;
/** A frame longer than this while typing is logged (a keystroke's budget). */
export const LONG_TYPING_FRAME_MS = 50;
/** A frame longer than this while scrolling is logged. */
export const LONG_SCROLLING_FRAME_MS = 100;
/** A frame this soon after a key or a scroll counts as typing or scrolling. */
const ACTIVITY_MS = 1000;
/** Long frames are added up for this long, then logged as one entry. */
const BATCH_MS = 5000;

/** What the user was doing when frames ran long. */
type Activity = 'typing' | 'scrolling';

/** The part of a `long-animation-frame` entry the log reads. */
export interface LongFrame {
  startTime: number;
  duration: number;
  scripts?: readonly {
    duration: number;
    invokerType?: string;
    sourceFunctionName?: string;
    sourceURL?: string;
  }[];
}

/** One slow entry, as the window sends it to the log. */
export interface SlowEntry {
  message: string;
  details: Record<string, string>;
}

const ms = (value: number) => String(Math.round(value));

/** Long frames added up for one entry. */
interface Batch {
  activity: Activity;
  view: string;
  count: number;
  longest: LongFrame;
}

/** Where the window is: the view in the page's place, or a page. */
export function currentView(doc: Document = document): string {
  return doc.querySelector('main')?.dataset.view ?? 'page';
}

/** A script's file name, without its folder, query or hash. */
function scriptFile(url: string | undefined): string {
  if (!url || !URL.canParse(url)) return '';
  const parsed = new URL(url);
  if (!['file:', 'http:', 'https:'].includes(parsed.protocol)) return '';
  return parsed.pathname.split('/').at(-1) ?? '';
}

/**
 * Which script took longest in a frame, as the log keeps it: the function
 * and the file's name, never the folder it lives in.
 */
export function slowestScript(frame: LongFrame): string | undefined {
  const script = [...(frame.scripts ?? [])].sort(
    (a, b) => b.duration - a.duration,
  )[0];
  if (!script) return undefined;
  const file = scriptFile(script.sourceURL);
  const name = script.sourceFunctionName || script.invokerType || 'script';
  return `${name}${file ? ` in ${file}` : ''}, ${ms(script.duration)} ms`;
}

/** The entry for a batch of long frames. */
export function longFramesEntry(batch: Batch): SlowEntry {
  const where = batch.view === 'page' ? 'a page' : `the ${batch.view} view`;
  const frames =
    batch.count === 1 ? '1 long frame' : `${batch.count} long frames`;
  const script = slowestScript(batch.longest);
  return {
    message: `${frames} while ${batch.activity} in ${where}, longest ${ms(batch.longest.duration)} ms`,
    details: {
      view: batch.view,
      activity: batch.activity,
      frames: String(batch.count),
      'longest ms': ms(batch.longest.duration),
      ...(script ? { 'slowest script': script } : {}),
    },
  };
}

export interface SlowWatchOptions {
  now?: () => number;
  /** Runs `then` once the window has painted. */
  afterPaint?: (then: () => void) => void;
  /** Where the user types and scrolls. */
  target?: Window;
}

export interface SlowWatch {
  /**
   * Starts timing a view as it opens. `done` ends it once `work` (the view's
   * loading) settles and the window has painted; a view opened after this
   * one drops it, since that open replaced it.
   */
  opening(label: string, view: string): { done(work?: unknown): void };
  /** Takes a long frame the window saw. */
  frame(frame: LongFrame): void;
  /** Logs the long frames still being added up, and stops. */
  stop(): void;
}

const paint = (then: () => void) =>
  requestAnimationFrame(() => setTimeout(then, 0));

/** Inputs kept per activity: Chromium reports a frame after later keys ran. */
const INPUTS_KEPT = 32;
/** Keys that scroll rather than type. */
const SCROLL_KEYS = new Set(['PageUp', 'PageDown']);

/**
 * Follows when the user typed or scrolled. Shortcuts (Ctrl, Alt or Cmd held)
 * are not typing: the view they open is timed on its own. Scrolling is the
 * wheel, a touch or Page Up and Down, never a scroll the app made itself.
 */
function trackInput(target: Window, now: () => number) {
  const inputs: Record<Activity, number[]> = { typing: [], scrolling: [] };
  const add = (activity: Activity) => {
    const times = inputs[activity];
    times.push(now());
    if (times.length > INPUTS_KEPT) times.shift();
  };
  const onKey = (event: KeyboardEvent) => {
    if (SCROLL_KEYS.has(event.key)) add('scrolling');
    else if (!event.ctrlKey && !event.metaKey && !event.altKey) add('typing');
  };
  const onScroll = () => add('scrolling');
  const listen = { capture: true, passive: true };
  target.addEventListener('keydown', onKey, listen);
  target.addEventListener('wheel', onScroll, listen);
  target.addEventListener('touchmove', onScroll, listen);
  return {
    /** Whether the user did `activity` up to a second before or during it. */
    during(activity: Activity, frame: LongFrame): boolean {
      const end = frame.startTime + frame.duration;
      return inputs[activity].some(
        (at) => at <= end && frame.startTime - at <= ACTIVITY_MS,
      );
    },
    stop() {
      target.removeEventListener('keydown', onKey, listen);
      target.removeEventListener('wheel', onScroll, listen);
      target.removeEventListener('touchmove', onScroll, listen);
    },
  };
}

/** Hands `frame` every long frame Chromium reports; returns what stops it. */
function observeLongFrames(frame: (entry: LongFrame) => void): () => void {
  const types =
    typeof PerformanceObserver === 'undefined'
      ? []
      : PerformanceObserver.supportedEntryTypes;
  if (!types.includes('long-animation-frame')) return () => undefined;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) frame(entry);
  });
  observer.observe({ type: 'long-animation-frame', buffered: false });
  return () => observer.disconnect();
}

/**
 * Logs what was slow in this window as `slow` entries in Diagnostics: a view
 * that took over `SLOW_VIEW_MS` to open, and long frames while the user
 * typed or scrolled, added up for a few seconds per entry. The host limits
 * how many a minute it keeps; nothing leaves the computer.
 */
export function createSlowWatch(
  api: SlowApi,
  {
    now = () => performance.now(),
    afterPaint = paint,
    target = window,
  }: SlowWatchOptions = {},
): SlowWatch {
  const openings = latestAnswer();
  const input = trackInput(target, now);
  let batch: Batch | undefined;
  let batchTimer: ReturnType<typeof setTimeout> | undefined;

  const record = ({ message, details }: SlowEntry) =>
    void api
      .call('diagnostics.record', {
        level: 'info',
        kind: 'slow',
        source: 'window',
        message,
        details,
      })
      .catch(() => undefined);

  function flush(): void {
    clearTimeout(batchTimer);
    batchTimer = undefined;
    if (batch) record(longFramesEntry(batch));
    batch = undefined;
  }

  /** What the user was doing during `frame`, when it ran over its budget. */
  function activityOf(frame: LongFrame): Activity | undefined {
    if (input.during('typing', frame) && frame.duration > LONG_TYPING_FRAME_MS)
      return 'typing';
    if (
      input.during('scrolling', frame) &&
      frame.duration > LONG_SCROLLING_FRAME_MS
    )
      return 'scrolling';
    return undefined;
  }

  function frame(entry: LongFrame): void {
    const activity = activityOf(entry);
    if (!activity) return;
    const view = currentView(target.document);
    if (batch && (batch.activity !== activity || batch.view !== view)) flush();
    if (!batch) {
      batch = { activity, view, count: 0, longest: entry };
      batchTimer = setTimeout(flush, BATCH_MS);
    }
    batch.count++;
    if (entry.duration > batch.longest.duration) batch.longest = entry;
  }

  const stopObserving = observeLongFrames(frame);
  // Frames still being added up are logged before the window goes.
  target.addEventListener('pagehide', flush);

  return {
    opening(label, view) {
      const mine = openings.ask();
      const started = now();
      return {
        done(work) {
          const measure = () =>
            afterPaint(() => {
              const took = now() - started;
              if (mine.stale() || took <= SLOW_VIEW_MS) return;
              record({
                message: `Opening ${label} took ${ms(took)} ms`,
                details: { view, ms: ms(took) },
              });
            });
          if (work instanceof Promise) void work.then(measure, measure);
          else measure();
        },
      };
    },
    frame,
    stop() {
      flush();
      stopObserving();
      input.stop();
      target.removeEventListener('pagehide', flush);
    },
  };
}

/** The main window's watch, once it started; views time their opens on it. */
let watch: SlowWatch | undefined;

/**
 * Starts timing a view as it opens, in the main window (nothing elsewhere,
 * such as in tests that start no watch). See `SlowWatch.opening`.
 */
export function openingView(
  label: string,
  view: string,
): { done(work?: unknown): void } {
  return watch?.opening(label, view) ?? { done: () => undefined };
}

/**
 * Opens a view through `open`, timed from now until what `open` returns
 * settles and the window paints. Returns what `open` returned.
 */
export function timeOpen<T>(label: string, view: string, open: () => T): T {
  const opened = openingView(label, view);
  const result = open();
  opened.done(result);
  return result;
}

/**
 * Starts logging what is slow in the main window: views that open slowly
 * through `openingView`, and long frames Chromium reports while the user
 * types or scrolls. Starting again stops the watch before.
 */
export function watchSlowWindow(
  api: SlowApi,
  options: SlowWatchOptions = {},
): SlowWatch {
  watch?.stop();
  watch = createSlowWatch(api, options);
  return watch;
}
