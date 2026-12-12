import type { ClonePhase } from '@ariadne/contracts';

/** What one line of Git's progress says. */
export interface ProgressLine {
  phase: ClonePhase;
  /** 0 to 100, or null when the line gives no share. */
  percent: number | null;
  /** Size and speed (`12.4 MiB, 3.1 MiB/s`), or empty. */
  detail: string;
}

/** Git's (and Git LFS's) words for each step, by phase. */
const STEPS: readonly (readonly [string, ClonePhase])[] = [
  ['Enumerating objects', 'counting'],
  ['Counting objects', 'counting'],
  ['Compressing objects', 'counting'],
  ['Receiving objects', 'receiving'],
  ['Resolving deltas', 'resolving'],
  ['Updating files', 'checkout'],
  ['Checking out files', 'checkout'],
  ['Downloading LFS objects', 'lfs'],
  ['Filtering content', 'lfs'],
];

/** Longest line read: Git's progress lines are short, the rest is not progress. */
const MAX_LINE_CHARS = 300;

/**
 * What a line of `git clone --progress` or `git lfs pull` says about how
 * far it is, or undefined for a line that is not progress. The text comes
 * from a server (`remote:` lines), so it is cut short and read with
 * `indexOf`, never an open-ended pattern.
 */
export function readProgress(raw: string): ProgressLine | undefined {
  const line = raw.trim().slice(0, MAX_LINE_CHARS);
  const said = line.startsWith('remote: ') ? line.slice(8).trim() : line;
  const step = STEPS.find(([words]) => said.startsWith(`${words}:`));
  if (!step) return undefined;
  const [words, phase] = step;
  const rest = said.slice(words.length + 1).trim();
  const percentAt = rest.indexOf('%');
  const percent =
    percentAt > 0 && percentAt <= 3 ? Number(rest.slice(0, percentAt)) : NaN;
  return {
    phase,
    percent: Number.isInteger(percent) && percent <= 100 ? percent : null,
    detail: detailOf(rest),
  };
}

/** `37% (370/1000), 1.20 MiB | 2.00 MiB/s` → `1.20 MiB, 2.00 MiB/s`. */
function detailOf(rest: string): string {
  const comma = rest.indexOf('), ');
  if (comma < 0) return '';
  return rest
    .slice(comma + 3)
    .replace(/, done\.?$/, '')
    .split(' | ')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(', ')
    .slice(0, 100);
}

/**
 * Splits output into lines as they come, on `\r` too, where Git redraws its
 * progress line. Keeps a line still being written for the next piece, and
 * never more than a few thousand characters of it.
 */
export function lineSplitter(onLine: (line: string) => void): {
  push(text: string): void;
  end(): void;
} {
  let pending = '';
  return {
    push(text) {
      const parts = (pending + text).split(/\r\n|\r|\n/);
      pending = (parts.pop() ?? '').slice(-4_000);
      for (const part of parts) if (part.trim() !== '') onLine(part);
    },
    end() {
      if (pending.trim() !== '') onLine(pending);
      pending = '';
    },
  };
}
