import type { UsageTokens } from '@ariadne/contracts';

/*
 * What the host and the log reader's worker thread (`worker.ts`) send each
 * other. Only counts and names cross: never any text of the work.
 */

/** The tools whose logs are read. */
export type LogTool = 'claude' | 'codex';

/** A sign-in folder to read the logs of, and the account they belong to. */
export interface LogRoot {
  tool: LogTool;
  /** The connection that signs in there (`ConnectionId`). */
  connection: string;
  folder: string;
}

/** What a Codex log's reader needs to go on mid-file. */
export interface CodexState {
  session: string | null;
  cwd: string | null;
  model: string | null;
  /** The session's last count, to take the next one from. */
  total: UsageTokens | null;
}

/** How far a file was read, and what the reader needs to go on. */
export interface FileProgress {
  path: string;
  /** Bytes read: always the end of a whole line. */
  offset: number;
  size: number;
  mtimeMs: number;
  state: CodexState | null;
}

/** One model turn a log tells of. */
export interface LogTurn {
  /** When, as `toISOString` writes it. */
  at: string;
  model: string | null;
  /** The tool's session (Claude Code's session, Codex's thread). */
  sessionId: string;
  /** The turn's id, unique for the tool. */
  requestId: string;
  /** The folder the session worked in, if the log says. */
  cwd: string | null;
  tokens: UsageTokens;
}

/** The host asks for a read of every log under `roots`. */
export interface ScanAsk {
  roots: LogRoot[];
  /** What was read of each file before. */
  known: FileProgress[];
}

/** What the worker sends back: a part of a file read, or the end. */
export type ScanMessage =
  | {
      type: 'file';
      root: LogRoot;
      progress: FileProgress;
      turns: LogTurn[];
      /** Lines skipped in this part. */
      skipped: number;
    }
  | {
      type: 'done';
      /** A folder that could not be listed, in words; null when all were. */
      problem: string | null;
    };
