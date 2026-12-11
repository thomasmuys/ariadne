import { closeSync, openSync, readSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { record } from '../../acp/acp-protocol.ts';
import { count, modelName } from '../counts.ts';
import { pathText } from './claude-log.ts';
import { idText, logTime, type LineResult } from './fields.ts';
import type { LogTurn, ReaderState } from './protocol.ts';

/*
 * Gemini CLI's chats (`<home>/.gemini/tmp/<project>/chats/session-*.jsonl`,
 * checked on 0.73): one JSON record per line. The first names the session
 * (`sessionId`, the id its ACP sessions go by too), and every model reply
 * is a record of type `gemini` with its `model` and, once the reply ends,
 * its `tokens`. A reply is written again each time it changes, under the
 * same id, so a turn is its message id and the store keeps it once.
 * Older versions kept the whole chat as one `.json` file instead. A
 * subagent's chat sits in a folder named after its parent session, whose
 * use it is. The project folder's `.project_root` names where it ran.
 */

/** The marker Gemini CLI leaves in a project's folder, naming the project. */
const PROJECT_ROOT_FILE = '.project_root';
/** Bytes read of it: one path. */
const MAX_ROOT_BYTES = 4_096;

/** A reader's state at the start of a Gemini CLI chat. */
export function freshGeminiState(file: string): ReaderState {
  const folder = dirname(file);
  const subagent = basename(folder) !== 'chats';
  const chats = subagent ? dirname(folder) : folder;
  return {
    // A subagent's use is its parent session's.
    session: subagent ? idText(basename(folder)) : null,
    cwd: projectRoot(dirname(chats)),
    model: null,
    total: null,
  };
}

/** The folder a Gemini CLI project folder stands for, if it says. */
function projectRoot(folder: string): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(join(folder, PROJECT_ROOT_FILE), 'r');
    const bytes = Buffer.alloc(MAX_ROOT_BYTES);
    const read = readSync(fd, bytes, 0, MAX_ROOT_BYTES, 0);
    return pathText(bytes.subarray(0, read).toString('utf8').trim());
  } catch {
    // Older versions named the folder by a hash and left no marker.
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The turn one line of a Gemini CLI chat tells of, keeping the session it
 * names in `state`.
 */
export function geminiTurn(line: string, state: ReaderState): LineResult {
  if (!line.includes('"tokens"') && !line.includes('"sessionId"'))
    return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return 'skip';
  }
  const entry = record(parsed);
  // The first line, or `$set` when a session is resumed.
  nameSession(entry, state);
  nameSession(record(entry['$set']), state);
  return geminiMessageTurn(entry, state);
}

/**
 * The turns of an older Gemini CLI chat, kept whole in one `.json` file,
 * and how many of its messages could not be read.
 */
export function geminiChatTurns(
  text: string,
  state: ReaderState,
): { turns: LogTurn[]; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { turns: [], skipped: 1 };
  }
  const chat = record(parsed);
  nameSession(chat, state);
  const messages = Array.isArray(chat['messages']) ? chat['messages'] : [];
  const turns: LogTurn[] = [];
  let skipped = 0;
  for (const message of messages) {
    const result = geminiMessageTurn(record(message), state);
    if (result === 'skip') skipped += 1;
    else if (result) turns.push(result);
  }
  return { turns, skipped };
}

/** Takes the session a chat's own record names, unless it is a subagent's. */
function nameSession(entry: Record<string, unknown>, state: ReaderState) {
  if (entry['kind'] === 'subagent' || entry['type'] !== undefined) return;
  const session = idText(entry['sessionId']);
  if (session !== null && (state.session === null || entry['kind'] === 'main'))
    state.session = session;
}

function geminiMessageTurn(
  entry: Record<string, unknown>,
  state: ReaderState,
): LineResult {
  if (entry['type'] !== 'gemini') return undefined;
  state.model = modelName(entry['model']) ?? state.model;
  const tokens = record(entry['tokens']);
  if (Object.keys(tokens).length === 0) return undefined;
  const at = logTime(entry['timestamp']);
  const id = idText(entry['id']);
  if (at === undefined || id === null || state.session === null) return 'skip';
  const cached = count(tokens['cached']);
  const thoughts = count(tokens['thoughts']);
  const spent = {
    // Gemini counts cached input inside the prompt, and the tools' own
    // prompts apart from it.
    input: Math.max(0, count(tokens['input']) + count(tokens['tool']) - cached),
    cacheRead: cached,
    cacheWrite: 0,
    // Thoughts are billed as output: counted inside it and on their own.
    output: count(tokens['output']) + thoughts,
    reasoning: thoughts,
  };
  if (Object.values(spent).every((value) => value === 0)) return undefined;
  return {
    at,
    model: state.model,
    sessionId: state.session,
    // Gemini CLI sets a reply's tokens once; the first record of it that
    // has them is kept, and later copies add nothing.
    requestId: id,
    cwd: state.cwd,
    tokens: spent,
  };
}
