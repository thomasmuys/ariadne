import { NO_TOKENS, type UsageTokens } from '@ariadne/contracts';
import { record } from '../acp/acp-protocol.ts';
import { count, MAX_COUNT, modelName } from './counts.ts';

/*
 * What each tool says about the tokens a turn took, read into one shape.
 * Everything here comes from another program, so every field is checked
 * and capped; text it sends along is never kept.
 */

/** One model's tokens, as a tool reported them. */
export interface UsageReport {
  /** As the tool names it; null when it did not say. */
  model: string | null;
  tokens: UsageTokens;
  /** What the tool said it cost at API prices; null when it did not say. */
  costUsd: number | null;
  /** False when the tool did not say how many tokens it took. */
  reported: boolean;
}

/**
 * Reports from one turn. Cumulative reports count everything the tool's
 * session has spent so far, so the store keeps only what is new since the
 * last: `'model'` counts each model on its own (Claude Code's
 * `modelUsage`), `'session'` the whole session whatever its model (Codex's
 * `total`, an ACP agent's `usage`). `false` counts only this turn.
 */
export interface UsageBatch {
  cumulative: false | 'model' | 'session';
  /**
   * A turn that ended before the tool counted it (stopped, or the program
   * broke down): its reports are what that turn alone spent, kept as they
   * are and added to the session's count, which a later count of the same
   * session may already include.
   */
  unfinished?: boolean;
  reports: UsageReport[];
}

/** A cost from another program, or null when it is not one. */
function cost(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    return null;
  return Math.min(value, MAX_COUNT);
}

/** Most models a report lists: more is not a real session. */
const MAX_MODELS = 20;

/**
 * Claude Code's `modelUsage` from a `result` message: per model, what the
 * whole session spent so far (subagents and compaction included).
 */
export function claudeUsage(modelUsage: unknown): UsageBatch {
  const reports = Object.entries(record(modelUsage))
    .slice(0, MAX_MODELS)
    .map(([model, value]): UsageReport => {
      const usage = record(value);
      return {
        model: modelName(model),
        tokens: {
          input: count(usage['inputTokens']),
          cacheRead: count(usage['cacheReadInputTokens']),
          cacheWrite: count(usage['cacheCreationInputTokens']),
          output: count(usage['outputTokens']),
          reasoning: count(usage['thinkingTokens']),
        },
        costUsd: cost(usage['costUSD']),
        reported: true,
      };
    });
  return { cumulative: 'model', reports };
}

/**
 * Codex's `thread/tokenUsage/updated`: what the thread spent so far
 * (`total`). Codex counts cached input inside its input, which is taken
 * out here, and reasoning inside its output, as Ariadne does.
 */
export function codexUsage(
  params: unknown,
  model: string | null,
): UsageBatch | undefined {
  const total = record(record(record(params)['tokenUsage'])['total']);
  if (Object.keys(total).length === 0) return undefined;
  const cacheRead = count(total['cachedInputTokens']);
  const cacheWrite = count(total['cacheWriteInputTokens']);
  return {
    cumulative: 'session',
    reports: [
      {
        model,
        tokens: {
          input: Math.max(
            0,
            count(total['inputTokens']) - cacheRead - cacheWrite,
          ),
          cacheRead,
          cacheWrite,
          output: count(total['outputTokens']),
          reasoning: count(total['reasoningOutputTokens']),
        },
        costUsd: null,
        reported: true,
      },
    ],
  };
}

/**
 * An ACP agent's turn: the `usage` its `session/prompt` answer carries
 * (still a draft of the protocol: what the session spent so far), and the
 * session's cost in dollars from its last `usage_update`, if it sent one.
 * An agent that says neither still leaves a turn, marked as not reported.
 * Its `inputTokens` hold cached input too, which is taken out here: the
 * protocol says so (its end-turn token usage RFD), and Gemini CLI 0.73
 * and Copilot CLI 1.0.125 both count it that way (#1024).
 */
export function acpUsage(
  answer: unknown,
  model: string | null,
  sessionCost: unknown,
): UsageBatch {
  const usage = record(record(answer)['usage']);
  const reported = Object.keys(usage).length > 0;
  const cacheRead = count(usage['cachedReadTokens']);
  const cacheWrite = count(usage['cachedWriteTokens']);
  const spent = record(sessionCost);
  return {
    cumulative: 'session',
    reports: [
      {
        model,
        tokens: reported
          ? {
              input: Math.max(
                0,
                count(usage['inputTokens']) - cacheRead - cacheWrite,
              ),
              cacheRead,
              cacheWrite,
              output: count(usage['outputTokens']),
              reasoning: count(usage['thoughtTokens']),
            }
          : NO_TOKENS,
        costUsd: spent['currency'] === 'USD' ? cost(spent['amount']) : null,
        reported,
      },
    ],
  };
}

/** The AI SDK's usage of one answer from a local model server. */
export function modelServerUsage(
  usage: unknown,
  model: string | null,
): UsageBatch {
  const data = record(usage);
  const inputs = record(data['inputTokenDetails']);
  const outputs = record(data['outputTokenDetails']);
  const reported = data['inputTokens'] !== undefined;
  const cacheRead = count(inputs['cacheReadTokens']);
  const cacheWrite = count(inputs['cacheWriteTokens']);
  return {
    cumulative: false,
    reports: [
      {
        model,
        tokens: {
          input:
            inputs['noCacheTokens'] === undefined
              ? Math.max(0, count(data['inputTokens']) - cacheRead - cacheWrite)
              : count(inputs['noCacheTokens']),
          cacheRead,
          cacheWrite,
          output: count(data['outputTokens']),
          reasoning: count(outputs['reasoningTokens']),
        },
        costUsd: null,
        reported,
      },
    ],
  };
}
