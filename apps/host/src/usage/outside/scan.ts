import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { antigravityStore } from './antigravity-store.ts';
import { claudeTurn } from './claude-log.ts';
import { codexTurn, freshCodexState } from './codex-log.ts';
import { copilotStore } from './copilot-store.ts';
import {
  databaseStat,
  readDatabase,
  type DatabaseReader,
} from './database-logs.ts';
import type { LineResult } from './fields.ts';
import { freshGeminiState, geminiChatTurns, geminiTurn } from './gemini-log.ts';
import { logFiles, MAX_FILES, shortPath } from './log-files.ts';
import { readLogPart } from './log-lines.ts';
import type {
  FileProgress,
  LogRoot,
  LogTool,
  LogTurn,
  ReaderState,
  ScanAsk,
  ScanMessage,
} from './protocol.ts';

/*
 * One read of every log under the tools' folders: finds the tools' log
 * files and databases, reads what each gained since the last read, and
 * sends the turns a part at a time. Runs in the worker thread
 * (`worker.ts`); tests call it directly.
 */

/** Bytes read from one file before its turns are sent on. */
const PART_BYTES = 8 * 1024 * 1024;
/** Largest chat read whole (older Gemini CLI): far past any real one. */
const MAX_WHOLE_BYTES = 64 * 1024 * 1024;

const DATABASES: Partial<Record<LogTool, DatabaseReader>> = {
  copilot: copilotStore,
  antigravity: antigravityStore,
};

type Send = (message: ScanMessage) => void;

export function scanLogs({ roots, known }: ScanAsk, send: Send): void {
  const before = new Map(known.map((file) => [file.path, file]));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const root of roots) {
    for (const path of logFiles(root, problems)) {
      if (seen.size >= MAX_FILES) break;
      if (seen.has(path)) continue;
      seen.add(path);
      const known = before.get(path);
      const database = DATABASES[root.tool];
      if (!database) readFile(root, path, known, send);
      else if (!readToolDatabase(root, { path, known, database }, send))
        problems.push(`Could not read ${shortPath(path)}.`);
    }
  }
  send({ type: 'done', problem: problems[0] ?? null });
}

function readToolDatabase(
  root: LogRoot,
  {
    path,
    known,
    database,
  }: {
    path: string;
    known: FileProgress | undefined;
    database: DatabaseReader;
  },
  send: Send,
): boolean {
  const stat = databaseStat(path);
  if (!stat) return true;
  if (known?.size === stat.size && known.mtimeMs === stat.mtimeMs) return true;
  return readDatabase(
    database,
    { path, offset: known?.offset ?? 0, ...stat, state: null },
    ({ turns, skipped }, progress) =>
      send({ type: 'file', root, progress, turns, skipped }),
  );
}

/** A reader's state at the start of a file, for the tools that keep one. */
function freshState(tool: LogTool, path: string): ReaderState | null {
  if (tool === 'codex') return freshCodexState(path);
  if (tool === 'gemini') return freshGeminiState(path);
  return null;
}

/**
 * Where to read `path` from, or undefined when it has not changed since
 * `before`. A file that shrank was written anew: it is read from the
 * start, as is a chat kept whole, which is written anew on every change.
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
  const goesOn =
    before !== undefined && size >= before.offset && !isWholeChat(path);
  const state =
    goesOn && before.state ? { ...before.state } : freshState(root.tool, path);
  return { path, offset: goesOn ? before.offset : 0, size, mtimeMs, state };
}

const isWholeChat = (path: string) => path.endsWith('.json');

/** The turn one line tells of, by the tool that wrote it. */
function lineTurn(
  tool: LogTool,
  line: { text: string; at: number },
  { state, session }: { state: ReaderState | null; session: string },
): LineResult {
  if (state === null) return claudeTurn(line.text, { session, at: line.at });
  return tool === 'gemini'
    ? geminiTurn(line.text, state)
    : codexTurn(line.text, state);
}

/** Reads what `path` gained since `before`, a part at a time. */
function readFile(
  root: LogRoot,
  path: string,
  before: FileProgress | undefined,
  send: Send,
): void {
  const progress = startOf(root, path, before);
  if (!progress) return;
  if (isWholeChat(path)) {
    readWholeChat(root, progress, send);
    return;
  }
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
      const result = lineTurn(root.tool, line, {
        state: progress.state,
        session,
      });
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

/** Reads a chat kept whole in one file (older Gemini CLI) at once. */
function readWholeChat(root: LogRoot, progress: FileProgress, send: Send) {
  const { state } = progress;
  if (!state) return;
  let read: { turns: LogTurn[]; skipped: number } = { turns: [], skipped: 1 };
  if (progress.size <= MAX_WHOLE_BYTES) {
    const text = readWhole(progress.path, progress.size);
    if (text === undefined) return;
    read = geminiChatTurns(text, state);
  }
  progress.offset = progress.size;
  send({
    type: 'file',
    root,
    progress: { ...progress },
    ...read,
    wholeFile: true,
  });
}

function readWhole(path: string, size: number): string | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const bytes = Buffer.alloc(size);
    const read = readSync(fd, bytes, 0, size, 0);
    return bytes.subarray(0, read).toString('utf8');
  } catch {
    // Locked or gone: the caller tries again on the next read.
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
