import { record } from '../../acp/acp-protocol.ts';
import { count, modelName } from '../counts.ts';
import type { LogTurn } from './protocol.ts';
import { idText, logTime, type LineResult } from './fields.ts';

/*
 * Claude Code's session logs (`<sign-in folder>/projects/**\/*.jsonl`):
 * one JSON object per line, and every reply of the model a line of type
 * `assistant` with its `model` and `usage`. A reply in several parts
 * repeats its message id and request id on each line; the first is kept
 * (as ccusage counts them), since the store keeps one turn per id.
 */

/** Claude Code's name for replies it made up itself, which cost nothing. */
const SYNTHETIC = '<synthetic>';

/**
 * The turn one line of a Claude Code log tells of. `fallback` names the
 * session and place when the line doesn't: the file's name and the line's
 * offset in it.
 */
export function claudeTurn(
  line: string,
  fallback: { session: string; at: number },
): LineResult {
  // Most lines are prompts, tool results and summaries: no need to parse them.
  if (!line.includes('"usage"')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return 'skip';
  }
  const entry = record(parsed);
  if (entry['type'] !== 'assistant' || entry['isApiErrorMessage'] === true)
    return undefined;
  const message = record(entry['message']);
  const usage = record(message['usage']);
  const model = modelName(message['model']);
  if (Object.keys(usage).length === 0 || model === SYNTHETIC) return undefined;
  const at = logTime(entry['timestamp']);
  if (at === undefined) return 'skip';
  const tokens = {
    input: count(usage['input_tokens']),
    cacheRead: count(usage['cache_read_input_tokens']),
    cacheWrite: count(usage['cache_creation_input_tokens']),
    output: count(usage['output_tokens']),
    reasoning: 0,
  };
  if (Object.values(tokens).every((value) => value === 0)) return undefined;
  const session = idText(entry['sessionId']) ?? fallback.session;
  const messageId = idText(message['id']);
  const requestId = idText(entry['requestId']);
  const turn: LogTurn = {
    at,
    model,
    sessionId: session,
    requestId:
      messageId === null
        ? `${session}@${fallback.at}`
        : requestId === null
          ? messageId
          : `${messageId}:${requestId}`,
    cwd: pathText(entry['cwd']),
    tokens,
  };
  return turn;
}

/** Longest folder path believed. */
const MAX_PATH_CHARS = 4_096;

/** A folder path from a log, or null when it isn't one. */
export function pathText(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  if (value.length > MAX_PATH_CHARS) return null;
  return value;
}
