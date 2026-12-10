/**
 * The download speed and time left shown while an update downloads, kept
 * free of Electron so main can measure and the update line can format it.
 */

/** What electron-updater reports about a download, about once a second. */
export interface DownloadProgress {
  percent: number;
  /** Bytes received so far. */
  transferred?: number;
  /** Bytes in the whole download. */
  total?: number;
  /** electron-updater's average since the download started. */
  bytesPerSecond?: number;
}

/** A steady speed and time left for the update line. */
export interface DownloadPace {
  bytesPerSecond?: number;
  secondsLeft?: number;
}

/** How far back the speed looks, so one slow second doesn't make it jump. */
const WINDOW_MS = 5_000;

/**
 * Turns progress reports into a speed averaged over the last few seconds.
 * electron-updater's own `bytesPerSecond` averages over the whole download,
 * so it lags far behind when the connection speeds up or slows down; it only
 * stands in until two reports a second apart give a real measure.
 */
export class DownloadMeter {
  readonly #now: () => number;
  #samples: { at: number; transferred: number }[] = [];

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Forgets earlier downloads. */
  reset(): void {
    this.#samples = [];
  }

  /** Adds a report and returns the pace to show after it. */
  add(progress: DownloadProgress): DownloadPace {
    const { transferred, total } = progress;
    if (!isCount(transferred)) return {};
    const at = this.#now();
    // A download that started over (a retry) measures afresh.
    const last = this.#samples.at(-1);
    if (last && transferred < last.transferred) this.#samples = [];
    const samples = this.#samples;
    samples.push({ at, transferred });
    // Keep the newest report from before the window, so the window is full.
    while (samples.length > 2 && at - samples[1]!.at >= WINDOW_MS) {
      samples.shift();
    }
    const first = samples[0]!;
    const elapsed = at - first.at;
    const measured =
      elapsed >= 1_000
        ? ((transferred - first.transferred) * 1_000) / elapsed
        : progress.bytesPerSecond;
    if (!isCount(measured) || measured <= 0) return {};
    const bytesPerSecond = Math.round(measured);
    const secondsLeft =
      isCount(total) && total > transferred
        ? Math.ceil((total - transferred) / measured)
        : undefined;
    return secondsLeft === undefined
      ? { bytesPerSecond }
      : { bytesPerSecond, secondsLeft };
  }
}

function isCount(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

/** "850 KB", "2.4 MB", "85 MB", "1.2 GB": a size in calm, rounded steps. */
export function sizeLabel(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / KB))} KB`;
  const [value, unit] = bytes < GB ? [bytes / MB, 'MB'] : [bytes / GB, 'GB'];
  return `${value < 9.95 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

/** "850 KB/s", "2.4 MB/s", "12 MB/s". */
export function speedLabel(bytesPerSecond: number): string {
  return `${sizeLabel(bytesPerSecond)}/s`;
}

/**
 * "about 30 s left", "about 4 min left", "about 2 h left". Rounded so the
 * number moves in calm steps; nothing for a download that is about done or
 * would take more than a day.
 */
export function timeLeftLabel(seconds: number): string | undefined {
  if (seconds < 1 || seconds > 86_400) return undefined;
  if (seconds < 10) return `about ${Math.ceil(seconds)} s left`;
  if (seconds < 55) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  if (seconds < 3_570) return `about ${Math.round(seconds / 60)} min left`;
  return `about ${Math.round(seconds / 3_600)} h left`;
}

/** "2.4 MB/s, about 30 s left", or just the speed. Empty until measured. */
export function paceLabel({
  bytesPerSecond,
  secondsLeft,
}: DownloadPace): string {
  if (bytesPerSecond === undefined) return '';
  const left =
    secondsLeft === undefined ? undefined : timeLeftLabel(secondsLeft);
  return left
    ? `${speedLabel(bytesPerSecond)}, ${left}`
    : speedLabel(bytesPerSecond);
}
