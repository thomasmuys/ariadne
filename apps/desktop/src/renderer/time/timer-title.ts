import { entryMs, type RunningTimer } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { followHost, type FollowHostApi } from '../follow-host.ts';
import { clockText } from './time-text.ts';
import { latestAnswer } from '../latest-answer.ts';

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
  api: Pick<AriadneBridge, 'call'> & FollowHostApi;
  target?: Pick<Document, 'title'>;
  now?: () => Date;
}): void {
  const base = target.title;
  let running: RunningTimer | null = null;
  let ticker: ReturnType<typeof setInterval> | undefined;
  const loads = latestAnswer();

  const draw = () => {
    target.title = timerTitle(running, base, now());
  };

  async function load(): Promise<void> {
    const mine = loads.ask();
    let answer: RunningTimer | null;
    try {
      answer = await api.call('timeEntries.running');
    } catch {
      // The host went away: keep the title; reconnecting loads again.
      return;
    }
    if (mine.stale()) return;
    running = answer;
    clearInterval(ticker);
    ticker = running ? setInterval(draw, 1000) : undefined;
    draw();
  }

  followHost(api, {
    load: () => void load(),
    events: ['timeEntries.changed', 'tasks.changed'],
  });
}
