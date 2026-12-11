import { readdirSync, statSync, type Dirent } from 'node:fs';
import { basename, join } from 'node:path';
import { claudeTurn } from './claude-log.ts';
import { codexTurn, freshCodexState } from './codex-log.ts';
import type { LineResult } from './fields.ts';
import { readLogPart } from './log-lines.ts';
import type {
  FileProgress,
  LogRoot,
  LogTool,
  LogTurn,
  ScanAsk,
  ScanMessage,
} from './protocol.ts';

/*
 * One read of every log under the sign-in folders: finds the tools' log
 * files, reads what each gained since the last read, and sends the turns
 * a part at a time. Runs in the worker thread (`worker.ts`); tests call
 * it directly.
 */

/** Most log files looked at: years of daily use stay well under it. */
const MAX_FILES = 50_000;
/** How deep under a tool's log folder files are looked for. */
const MAX_DEPTH = 5;
/** Bytes read from one file before its turns are sent on. */
const PART_BYTES = 8 * 1024 * 1024;

/** Where each tool keeps its logs in a sign-in folder, and their names. */
const LOGS: Record<LogTool, { folders: string[]; file: RegExp }> = {
  claude: { folders: ['projects'], file: /\.jsonl$/ },
  codex: {
    folders: ['sessions', 'archived_sessions'],
    file: /^rollout-.*\.jsonl$/,
  },
};

export function scanLogs(
  { roots, known }: ScanAsk,
  send: (message: ScanMessage) => void,
): void {
  const before = new Map(known.map((file) => [file.path, file]));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const root of roots) {
    for (const path of logFiles(root, problems)) {
      if (seen.size >= MAX_FILES) break;
      if (seen.has(path)) continue;
      seen.add(path);
      readFile(root, path, before.get(path), send);
    }
  }
  send({ type: 'done', problem: problems[0] ?? null });
}

/** The log files under a root's folders, as deep as `MAX_DEPTH`. */
function logFiles(root: LogRoot, problems: string[]): string[] {
  const { folders, file } = LOGS[root.tool];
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
      if (entry.isDirectory() && depth < MAX_DEPTH) walk(path, depth + 1);
      else if (entry.isFile() && file.test(entry.name)) found.push(path);
    }
  };
  for (const folder of folders) walk(join(root.folder, folder), 0);
  return found;
}

/** Longest folder path a problem names: its end, which says most. */
const MAX_SHOWN_PATH = 200;

function shortPath(path: string): string {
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

/**
 * Where to read `path` from, or undefined when it has not changed since
 * `before`. A file that shrank was written anew: it is read from the start.
 */
function startOf(
  root: LogRoot,
  path: string,
  before: FileProgress | undefined,
): FileProgress | undefined {
  let size: number;
  let mtimeMs: number;
  try {
    ({ size, mtimeMs } = statSync(path));
  } catch {
    // Gone since it was listed: the next read finds whatever replaced it.
    return undefined;
  }
  if (before?.size === size && before.mtimeMs === mtimeMs) return undefined;
  const goesOn = before !== undefined && size >= before.offset;
  const state =
    root.tool === 'codex'
      ? goesOn && before.state
        ? { ...before.state }
        : freshCodexState(path)
      : null;
  return { path, offset: goesOn ? before.offset : 0, size, mtimeMs, state };
}

/** Reads what `path` gained since `before`, a part at a time. */
function readFile(
  root: LogRoot,
  path: string,
  before: FileProgress | undefined,
  send: (message: ScanMessage) => void,
): void {
  const progress = startOf(root, path, before);
  if (!progress) return;
  const session = basename(path, '.jsonl');
  while (progress.offset < progress.size) {
    let part;
    try {
      part = readLogPart(path, { from: progress.offset, budget: PART_BYTES });
    } catch {
      // Unreadable now (locked, gone): tried again on the next read.
      return;
    }
    const turns: LogTurn[] = [];
    let skipped = part.tooLong;
    for (const line of part.lines) {
      const result: LineResult =
        progress.state === null
          ? claudeTurn(line.text, { session, at: line.at })
          : codexTurn(line.text, progress.state);
      if (result === 'skip') skipped += 1;
      else if (result) turns.push(result);
    }
    // Only a line still being written: it waits for the next read.
    if (part.end === progress.offset) return;
    progress.offset = part.end;
    // Sent even with no turns, so the next read starts past these lines.
    send({
      type: 'file',
      root,
      progress: { ...progress, state: progress.state && { ...progress.state } },
      turns,
      skipped,
    });
  }
}
