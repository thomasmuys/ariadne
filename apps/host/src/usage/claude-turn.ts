import type { UsageTokens } from '@ariadne/contracts';
import { record } from '../acp/acp-protocol.ts';
import { CLAUDE_SYNTHETIC, claudeTokens, modelName } from './counts.ts';
import type { UsageBatch, UsageReport } from './reports.ts';

/** Most replies one turn keeps track of: more is not a real turn. */
const MAX_REPLIES = 10_000;

const TOKEN_TYPES = [
  'input',
  'cacheRead',
  'cacheWrite',
  'output',
  'reasoning',
] as const satisfies readonly (keyof UsageTokens)[];

/**
 * What a Claude Code turn has spent so far, from the `usage` each of its
 * replies carries, before the turn's `modelUsage` counts it at the end.
 * Claude Code sends a reply in several assistant messages that repeat its
 * id, each with the usage known by then: each id counts once, at its
 * highest.
 */
export class ClaudeTurnUsage {
  readonly #replies = new Map<
    string,
    { model: string | null; tokens: UsageTokens }
  >();

  /**
   * Takes the `message` of one assistant message from the Agent SDK. Says
   * whether what the turn spent went up.
   */
  add(message: unknown): boolean {
    const reply = record(message);
    const id = reply['id'];
    const usage = record(reply['usage']);
    const model = modelName(reply['model']);
    if (
      typeof id !== 'string' ||
      id === '' ||
      id.length > 200 ||
      Object.keys(usage).length === 0 ||
      model === CLAUDE_SYNTHETIC
    )
      return false;
    const known = this.#replies.get(id);
    if (!known && this.#replies.size >= MAX_REPLIES) return false;
    const tokens = claudeTokens(usage);
    if (known) {
      const grew = TOKEN_TYPES.some(
        (type) => tokens[type] > known.tokens[type],
      );
      if (!grew) return false;
      for (const type of TOKEN_TYPES)
        tokens[type] = Math.max(tokens[type], known.tokens[type]);
    } else if (TOKEN_TYPES.every((type) => tokens[type] === 0)) return false;
    this.#replies.set(id, { model, tokens });
    return true;
  }

  /** Whether the turn has spent anything yet. */
  get spent(): boolean {
    return this.#replies.size > 0;
  }

  /** What the turn spent so far, one report per model. */
  reports(): UsageReport[] {
    const byModel = new Map<string | null, UsageTokens>();
    for (const { model, tokens } of this.#replies.values()) {
      const sum = byModel.get(model);
      if (!sum) byModel.set(model, { ...tokens });
      else for (const type of TOKEN_TYPES) sum[type] += tokens[type];
    }
    return [...byModel].map(([model, tokens]) => ({
      model,
      tokens,
      costUsd: null,
      reported: true,
    }));
  }

  /**
   * What a turn that ended before Claude Code counted it (stopped, or the
   * program broke down) spent, to keep as it is.
   */
  unfinished(): UsageBatch {
    return { cumulative: 'model', unfinished: true, reports: this.reports() };
  }

  /** Starts on the next turn. */
  clear(): void {
    this.#replies.clear();
  }
}
