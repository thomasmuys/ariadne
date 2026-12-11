import type { AssistantChoice } from '@ariadne/contracts';
import type { UsageStore } from '../usage/store.ts';
import type { Reply } from './reply.ts';

/** Who a reply's tokens are counted for, besides the tool it asked. */
export interface ReplySpender {
  /** Null for a connection test, which keeps no conversation. */
  conversationId: string | null;
  projectId: string | null;
  identityId: string | null;
}

/**
 * Keeps the tokens a reply spent, as `ai` signed in for it. A reply that
 * failed or was stopped still spent what its tool reported.
 */
export function recordReplyUsage(
  usage: UsageStore | undefined,
  reply: Reply,
  { ai, ...spender }: ReplySpender & { ai: AssistantChoice },
): void {
  if (!usage) return;
  recordReplyLimits(usage, reply, ai);
  if (!reply.usage) return;
  const { sessionId, ...batch } = reply.usage;
  // A model picked for the reply names its tokens when the tool did not.
  const picked = 'model' in ai ? (ai.model ?? null) : null;
  try {
    usage.record({
      ...batch,
      reports: batch.reports.map((report) => ({
        ...report,
        model: report.model ?? picked,
      })),
      owner: {
        tool: ai.provider,
        connection:
          'connection' in ai && ai.connection ? ai.connection : ai.provider,
        ...spender,
      },
      sessionId,
    });
  } catch (error) {
    console.error("[host] could not record a reply's usage", error);
  }
}

/** Keeps the plan's usage windows Claude Code or Codex reported in a reply. */
function recordReplyLimits(
  usage: UsageStore,
  reply: Reply,
  ai: AssistantChoice,
): void {
  if (!reply.limits?.length) return;
  if (ai.provider !== 'claude' && ai.provider !== 'codex') return;
  try {
    usage.limits.report(
      {
        tool: ai.provider,
        account:
          'connection' in ai && ai.connection ? ai.connection : ai.provider,
      },
      reply.limits,
    );
  } catch (error) {
    console.error("[host] could not record a reply's limits", error);
  }
}
