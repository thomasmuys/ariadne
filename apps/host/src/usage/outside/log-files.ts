import { readdirSync, type Dirent } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { LogRoot, LogTool } from './protocol.ts';

/*
 * Where each tool keeps its usage under a root folder, and finding those
 * files: logs of whole lines, or a database of its own.
 */

/** Most log files looked at: years of daily use stay well under it. */
export const MAX_FILES = 50_000;

interface LogPlace {
  /** Folders under the root to look in. */
  folders: string[];
  file: RegExp;
  /** How deep under those folders files are looked for. */
  depth: number;
  /** Whether a file found is a log to keep; all of them when left out. */
  keep?: (path: string) => boolean;
}

const LOG_PLACES: Record<LogTool, LogPlace> = {
  claude: { folders: ['projects'], file: /\.jsonl$/, depth: 5 },
  codex: {
    folders: ['sessions', 'archived_sessions'],
    file: /^rollout-.*\.jsonl$/,
    depth: 5,
  },
  // `<project>/chats/<chat>`, or `<project>/chats/<parent>/<chat>` for a
  // subagent's; older versions kept a chat as one `.json` file.
  gemini: {
    folders: [join('.gemini', 'tmp')],
    file: /\.jsonl?$/,
    depth: 3,
    keep: (path) =>
      basename(dirname(path)) === 'chats' ||
      basename(dirname(dirname(path))) === 'chats',
  },
  copilot: {
    folders: [''],
    file: /^session-store\.db$/,
    depth: 0,
  },
  antigravity: {
    folders: [join('.gemini', 'antigravity-cli', 'conversations')],
    file: /\.db$/,
    depth: 0,
  },
};

/** The log files under a root's folders, and what could not be listed. */
export function logFiles(root: LogRoot, problems: string[]): string[] {
  const { folders, file, depth: maxDepth, keep } = LOG_PLACES[root.tool];
  const found: string[] = [];
  const walk = (folder: string, depth: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch (error) {
      // A tool that never ran has no such folder: nothing to read.
      if (depth > 0 || !isMissing(error))
        problems.push(`Could not read ${shortPath(folder)}.`);
      return;
    }
    for (const entry of entries) {
      if (found.length >= MAX_FILES) return;
      const path = join(folder, entry.name);
      // Links are not followed: a loop of them would never end.
      if (entry.isDirectory() && depth < maxDepth) walk(path, depth + 1);
      else if (
        entry.isFile() &&
        file.test(entry.name) &&
        (keep?.(path) ?? true)
      )
        found.push(path);
    }
  };
  for (const folder of folders) walk(join(root.folder, folder), 0);
  return found;
}

/** Longest folder path a problem names: its end, which says most. */
const MAX_SHOWN_PATH = 200;

export function shortPath(path: string): string {
  return path.length > MAX_SHOWN_PATH
    ? `…${path.slice(-(MAX_SHOWN_PATH - 1))}`
    : path;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}
