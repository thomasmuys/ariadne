import type { UsageTokens } from '@ariadne/contracts';
import { record } from '../../acp/acp-protocol.ts';
import { count, modelName } from '../counts.ts';
import { pathText } from './claude-log.ts';
import { idText, logTime, type LineResult } from './fields.ts';
import type { ReaderState } from './protocol.ts';

/*
 * Codex's session logs (`<sign-in folder>/sessions/YYYY/MM/DD/rollout-*.jsonl`):
 * one `{timestamp, type, payload}` per line. `session_meta` names the
 * session (the thread Ariadne's runs know it by) and its folder,
 * `turn_context` the model and folder of each turn, and every
 * `token_count` event what the session spent so far
 * (`info.total_token_usage`) and in its last request. The total is what
 * is counted, less the one before: a count sent twice then adds nothing.
 */

const TOKEN_TYPES = [
  'input',
  'cacheRead',
  'cacheWrite',
  'output',
  'reasoning',
] as const satisfies readonly (keyof UsageTokens)[];

/** A reader's state at the start of a Codex log. */
export function freshCodexState(file: string): ReaderState {
  return { session: sessionOfFile(file), cwd: null, model: null, total: null };
}

/**
 * The turn one line of a Codex log tells of, keeping what later lines
 * need in `state`.
 */
export function codexTurn(line: string, state: ReaderState): LineResult {
  if (
    !line.includes('token_count') &&
    !line.includes('session_meta') &&
    !line.includes('turn_context')
  )
    return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return 'skip';
  }
  const entry = record(parsed);
  const payload = record(entry['payload']);
  switch (entry['type']) {
    case 'session_meta':
      state.session = idText(payload['id']) ?? state.session;
      state.cwd = pathText(payload['cwd']) ?? state.cwd;
      return undefined;
    case 'turn_context':
      state.cwd = pathText(payload['cwd']) ?? state.cwd;
      state.model = modelName(payload['model']) ?? state.model;
      return undefined;
    case 'event_msg':
      return payload['type'] === 'token_count'
        ? countedTurn(entry, payload, state)
        : undefined;
    default:
      return undefined;
  }
}

function countedTurn(
  entry: Record<string, unknown>,
  payload: Record<string, unknown>,
  state: ReaderState,
): LineResult {
  const info = record(payload['info']);
  // Codex sends counts without info before the first request: nothing yet.
  if (Object.keys(info).length === 0) return undefined;
  const when = logTime(entry['timestamp']);
  if (when === undefined || state.session === null) return 'skip';
  const total = codexTokens(info['total_token_usage']);
  const last = codexTokens(info['last_token_usage']);
  // Counts that are there but not numbers: not believed, and the last
  // good total stays the one the next is measured from.
  if (total === 'broken' || (total === undefined && last === 'broken'))
    return 'skip';
  let spent: UsageTokens | undefined;
  if (total) {
    spent = since(total, state.total);
    state.total = total;
  } else spent = last === 'broken' ? undefined : last;
  if (!spent || TOKEN_TYPES.every((type) => spent[type] === 0))
    return undefined;
  return {
    at: when,
    model: modelName(info['model']) ?? state.model,
    sessionId: state.session,
    // When and how much, not where in which file: a forked or archived
    // session's copy of the same count is then kept once.
    requestId: `${when}:${countKey(total ?? spent)}`,
    cwd: state.cwd,
    tokens: spent,
  };
}

const CODEX_FIELDS = [
  'input_tokens',
  'cached_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
] as const;

/** A count's figures, short, to name the turn it ended. */
const countKey = (tokens: UsageTokens) =>
  TOKEN_TYPES.map((type) => tokens[type]).join('.');

/**
 * Codex's counts as Ariadne keeps them: cached input apart from input,
 * reasoning counted inside output and on its own (as `codexUsage` does).
 * Undefined when there are none; `'broken'` when a figure is not a number.
 */
function codexTokens(value: unknown): UsageTokens | 'broken' | undefined {
  const usage = record(value);
  if (Object.keys(usage).length === 0) return undefined;
  const numbers = CODEX_FIELDS.every((field) => {
    const figure = usage[field];
    return (
      figure === undefined ||
      (typeof figure === 'number' && Number.isFinite(figure) && figure >= 0)
    );
  });
  if (!numbers) return 'broken';
  const cacheRead = count(usage['cached_input_tokens']);
  return {
    input: Math.max(0, count(usage['input_tokens']) - cacheRead),
    cacheRead,
    cacheWrite: 0,
    output: count(usage['output_tokens']),
    reasoning: count(usage['reasoning_output_tokens']),
  };
}

/** `total` less `before`; all of `total` when the count started over. */
function since(total: UsageTokens, before: UsageTokens | null): UsageTokens {
  if (!before || TOKEN_TYPES.some((type) => total[type] < before[type]))
    return total;
  const spent = { ...total };
  for (const type of TOKEN_TYPES) spent[type] -= before[type];
  return spent;
}

/** The thread id at the end of a rollout file's name, if it has one. */
function sessionOfFile(file: string): string | null {
  const match =
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(
      file,
    );
  return match?.[1] ?? null;
}
