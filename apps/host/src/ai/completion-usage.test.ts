import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from './ai.ts';
import type { ClaudeAccess } from '../claude-code/claude-complete.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { usageEntries } from '../db/usage-schema.ts';
import { IdentityStore } from '../identities/store.ts';
import { answeringModel } from '../test-fixtures/model.ts';
import { UsageStore } from '../usage/store.ts';

let database: OpenedDatabase;
let usage: UsageStore;
let identityId: string;

beforeEach(() => {
  database = openDatabase(':memory:');
  usage = new UsageStore(database.db);
  identityId = new IdentityStore({
    db: database.db,
    connections: { find: () => undefined },
  }).setup().defaultId;
});
afterEach(() => database.close());

/** A reply of Claude's in an assistant message, with what it spent. */
const reply = (id: string, output: number) =>
  ({
    type: 'assistant',
    session_id: 'answer-1',
    message: {
      id,
      model: 'claude-haiku-5-5',
      content: [{ type: 'text', text: 'Sure.' }],
      usage: {
        input_tokens: 40,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: output,
      },
    },
    parent_tool_use_id: null,
  }) as never;

/**
 * A Claude Code that answers in one reply, sent in two messages, and
 * counts it in its result; or, `stalling`, never ends until stopped.
 */
function claude({ stalling = false } = {}): ClaudeAccess {
  return {
    env: {},
    claudePath: () => Promise.resolve('claude'),
    query: ({ options }) => {
      const signal = options.abortController!.signal;
      async function* run() {
        yield {
          type: 'system',
          subtype: 'init',
          apiKeySource: 'none',
          session_id: 'answer-1',
        } as never;
        yield {
          type: 'rate_limit_event',
          rate_limit_info: {
            status: 'allowed_warning',
            rateLimitType: 'seven_day',
            utilization: 0.81,
          },
          session_id: 'answer-1',
        } as never;
        yield reply('msg_1', 3);
        yield reply('msg_1', 12);
        if (stalling) {
          await new Promise((resolve) =>
            signal.addEventListener('abort', resolve, { once: true }),
          );
          throw new Error('aborted');
        }
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'Sure.',
          session_id: 'answer-1',
          modelUsage: {
            'claude-haiku-5-5': {
              inputTokens: 40,
              outputTokens: 12,
              cacheReadInputTokens: 0,
              cacheCreationInputTokens: 0,
              costUSD: 0.001,
            },
          },
        } as never;
      }
      return run();
    },
  };
}

const completion = {
  instructions: 'Be brief.',
  prompt: 'Hi',
  maxOutputTokens: 50,
};

function service(access: ClaudeAccess = claude()) {
  return new AiService({
    db: database.db,
    claude: access,
    model: answeringModel(() => 'Hello.'),
    usage: {
      store: usage,
      spender: () => ({ identityId, connection: 'claude-w0rk1234' }),
    },
  });
}

function rows() {
  return database.db
    .select()
    .from(usageEntries)
    .orderBy(asc(usageEntries.id))
    .all()
    .map((row) => ({
      tool: row.tool,
      model: row.model,
      connection: row.connection,
      identityId: row.identityId,
      runId: row.runId,
      conversationId: row.conversationId,
      sessionId: row.sessionId,
      tokens: [row.input, row.output],
      reported: row.reported,
      costUsd: row.costUsd,
    }));
}

describe("the usage of the host's own answers", () => {
  it("keeps a Claude answer's tokens, as the identity's connection, on no run or chat", async () => {
    await service().complete(
      { provider: 'claude', model: 'claude-haiku-5-5' },
      completion,
    );
    expect(rows()).toEqual([
      {
        tool: 'claude',
        model: 'claude-haiku-5-5',
        connection: 'claude-w0rk1234',
        identityId,
        runId: null,
        conversationId: null,
        sessionId: null,
        tokens: [40, 12],
        reported: true,
        costUsd: 0.001,
      },
    ]);
  });

  it("keeps the usage window Claude Code reports with an answer, as the identity's connection", async () => {
    await service().complete(
      { provider: 'claude', model: 'claude-haiku-5-5' },
      completion,
    );
    expect(
      usage.limits.limits({ range: '30d', names: (id) => id, outside: true })
        .accounts,
    ).toEqual([
      expect.objectContaining({
        account: 'claude-w0rk1234',
        windows: [
          expect.objectContaining({
            name: 'Week',
            usedPercent: 81,
            status: 'warning',
          }),
        ],
      }),
    ]);
  });

  it('keeps what a stopped Claude answer spent, each reply once', async () => {
    const stop = new AbortController();
    const asked = service(claude({ stalling: true })).complete(
      { provider: 'claude', model: 'claude-haiku-5-5' },
      { ...completion, signal: stop.signal },
    );
    setTimeout(() => stop.abort(), 20);
    await expect(asked).rejects.toThrow('Stopped.');
    expect(rows()).toMatchObject([
      {
        tool: 'claude',
        model: 'claude-haiku-5-5',
        sessionId: null,
        tokens: [40, 12],
        reported: true,
        costUsd: null,
      },
    ]);
  });

  it("keeps a local model's tokens under the model asked for", async () => {
    await service().complete(
      { provider: 'local', model: 'qwen3:8b' },
      completion,
    );
    expect(rows()).toMatchObject([
      {
        tool: 'local',
        model: 'qwen3:8b',
        connection: 'local',
        identityId,
        sessionId: null,
        tokens: [1, 1],
      },
    ]);
  });
});
