// Memory and CPU, read every few seconds while something shows them
// (#1088): the Status panel or Settings › Diagnostics. Nothing is read while
// neither shows or the window is hidden, so watching costs nothing after.
import type {
  ResourceLine,
  ResourcePartId,
  ResourceUse,
} from '../../resources/channels.ts';
import { latestAnswer } from '../latest-answer.ts';

/** How often the numbers are read while they show. */
const READ_EVERY_MS = 2_000;

/** What each part is called. */
const PART_LABELS: Record<ResourcePartId, string> = {
  windows: 'Windows',
  web: 'Web pages',
  host: 'Background service',
  programs: 'Agent runs and tools',
  graphics: 'Graphics',
  app: 'App',
};

/** What each part is, for its tooltip. */
export const PART_HELP: Record<ResourcePartId, string> = {
  windows: "Ariadne's windows and what they show",
  web: 'Browser tabs, artifacts and embedded pages',
  host: 'Keeps your workspace, search and agents, and runs while windows are closed',
  programs:
    'Programs the background service started: agent runs, their tools and Git',
  graphics:
    'Drawing on screen; your computer shows no separate GPU load for it',
  app: 'The app itself and its helpers',
};

/** "640 MB", or "1.2 GB" from 1,000 MB. */
export function memoryText(mb: number): string {
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** "4%", "0.4%", or "…" before a second reading can say. */
export function cpuText(percent: number | null): string {
  if (percent === null) return '…';
  if (percent > 0 && percent < 1) return `${percent.toFixed(1)}%`;
  return `${Math.round(percent)}%`;
}

/**
 * The Status panel's line: "Memory 1.2 GB · CPU 4%", marked "(app only)"
 * while the background service is not counted.
 */
export function summaryText(use: ResourceUse): string {
  const line = `Memory ${memoryText(use.memoryMb)} · CPU ${cpuText(use.cpuPercent)}`;
  return use.host === 'connected' ? line : `${line} (app only)`;
}

/** A part's name, with its count where it says something. */
export function partName(line: ResourceLine): string {
  const label = PART_LABELS[line.id];
  return (line.id === 'web' || line.id === 'programs') && line.count
    ? `${label} (${line.count})`
    : label;
}

export interface ResourceFollower {
  /** Reads now and every few seconds after, until `stop`. */
  start(): void;
  stop(): void;
}

/**
 * Reads with `read` while started and the window shows, handing each
 * answer to `draw`, or the error to `failed`. Answers to readings made
 * before a `stop` are dropped.
 */
export function followResources(
  read: () => Promise<ResourceUse>,
  draw: (use: ResourceUse) => void,
  failed: (error: unknown) => void,
  everyMs = READ_EVERY_MS,
): ResourceFollower {
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answers = latestAnswer(() => started);

  function next(): void {
    clearTimeout(timer);
    timer = setTimeout(tick, everyMs);
  }

  function tick(): void {
    if (!started) return;
    // A hidden window reads again once it shows.
    if (document.hidden) return;
    const asked = answers.ask();
    void read().then(
      (use) => {
        if (asked.stale()) return;
        draw(use);
        next();
      },
      (error: unknown) => {
        if (asked.stale()) return;
        failed(error);
        next();
      },
    );
  }

  const onVisible = () => {
    if (started && !document.hidden) tick();
  };

  return {
    start() {
      if (started) return;
      started = true;
      document.addEventListener('visibilitychange', onVisible);
      tick();
    },
    stop() {
      started = false;
      clearTimeout(timer);
      answers.drop();
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
