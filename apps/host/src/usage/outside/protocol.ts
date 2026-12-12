import type { UsageTokens } from '@ariadne/contracts';

/*
 * What the host and the log reader's worker thread (`worker.ts`) send each
 * other. Only counts and names cross: never any text of the work.
 */

/** The tools whose logs are read. */
export type LogTool = 'claude' | 'codex' | 'gemini' | 'antigravity' | 'copilot';

/**
 * A folder to read the logs of, and the account they belong to: a tool's
 * sign-in folder, or the home folder it keeps its logs under.
 */
export interface LogRoot {
  tool: LogTool;
  /** The connection that signs in there (`ConnectionId`). */
  connection: string;
  folder: string;
}

/** What a reader of Codex or Gemini CLI logs needs to go on mid-file. */
export interface ReaderState {
  session: string | null;
  cwd: string | null;
  model: string | null;
  /** The session's last count, to take the next one from. */
  total: UsageTokens | null;
}

/** How far a file was read, and what the reader needs to go on. */
export interface FileProgress {
  path: string;
  /**
   * Bytes read, always the end of a whole line; in a tool's database, the
   * row to read from next.
   */
  offset: number;
  /** In a database, with its write-ahead log's. */
  size: number;
  mtimeMs: number;
  state: ReaderState | null;
}

/** One model turn a log tells of. */
export interface LogTurn {
  /** When, as `toISOString` writes it. */
  at: string;
  model: string | null;
  /**
   * The tool's session (Claude Code's session, Codex's thread): the id
   * its ACP sessions go by too, so Ariadne's own runs are known.
   */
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
      /**
       * Whether `skipped` counts the whole file, read whole again (an
       * older Gemini CLI chat), rather than adding to what it said before.
       */
      wholeFile?: boolean;
    }
  | {
      type: 'done';
      /** A folder that could not be listed, in words; null when all were. */
      problem: string | null;
    };
