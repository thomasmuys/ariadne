import { entryMs, type RunningTimer } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { clockText } from './time-text.ts';

/** The window title while a timer runs: `0:12:34 · T-3 Write the doc — Ariadne`. */
export function timerTitle(
  running: RunningTimer | null,
  base: string,
  now: Date,
): string {
  if (!running) return base;
  const title = running.taskTitle.trim() || 'Untitled';
  return `${clockText(entryMs(running.entry, now))} · ${running.taskKey} ${title} — ${base}`;
}

/**
 * Shows the running timer, and the task it runs on, in the window's title
 * bar, ticking every second. Follows timers started or stopped anywhere, and
 * renamed or deleted tasks.
 */
export function showTimerInTitle({
  api,
  target = document,
  now = () => new Date(),
}: {
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'onHostState'>;
  target?: Pick<Document, 'title'>;
  now?: () => Date;
}): void {
  const base = target.title;
  let running: RunningTimer | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let sequence = 0;

  const draw = () => {
    target.title = timerTitle(running, base, now());
  };

  async function load(): Promise<void> {
    const mine = ++sequence;
    let answer: RunningTimer | null;
    try {
      answer = await api.call('timeEntries.running');
    } catch {
      // The host went away: keep the title; reconnecting loads again.
      return;
    }
    if (mine !== sequence) return;
    running = answer;
    clearInterval(ticker);
    ticker = running ? setInterval(draw, 1000) : undefined;
    draw();
  }

  api.onHostEvent((event) => {
    if (
      event.event === 'timeEntries.changed' ||
      event.event === 'tasks.changed'
    )
      void load();
  });
  api.onHostState((state) => {
    if (state.status === 'connected') void load();
  });
  void load();
}
