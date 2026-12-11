import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiService, type ModelFactory } from './ai.ts';
import type { ClaudeAccess } from '../claude-code/claude-complete.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';

let database: OpenedDatabase;

beforeEach(() => {
  database = openDatabase(':memory:');
});
afterEach(() => database.close());

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};

function replying(words: string[], calls: unknown[] = []): ModelFactory {
  return (model, url) => {
    calls.push({ model, url });
    const chunks: LanguageModelV4StreamPart[] = [
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 't' },
      ...words.map((delta) => ({
        type: 'text-delta' as const,
        id: 't',
        delta,
      })),
      { type: 'text-end', id: 't' },
      {
        type: 'finish',
        finishReason: { unified: 'stop', raw: 'stop' },
        usage,
      },
    ];
    return new MockLanguageModelV4({
      doStream: async () => ({ stream: simulateReadableStream({ chunks }) }),
    });
  };
}

/** A Claude Code that answers every question with `text`. */
function claudeSaying(
  text: string,
  { apiKeySource = 'none', calls = [] as unknown[] } = {},
): ClaudeAccess {
  return {
    env: {},
    claudePath: () => Promise.resolve('claude'),
    query: ({ options }) => {
      calls.push(options);
      async function* run() {
        yield { type: 'system', subtype: 'init', apiKeySource } as never;
        yield {
          type: 'assistant',
          message: { content: [{ type: 'text', text }] },
          parent_tool_use_id: null,
        } as never;
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: text,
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

describe('complete', () => {
  it('asks a local model, capping the text', async () => {
    const calls: unknown[] = [];
    const ai = new AiService({
      db: database.db,
      model: replying(['Hello ', 'there', 'x'.repeat(60_000)], calls),
    });
    const text = await ai.complete(
      { provider: 'local', model: 'qwen3:8b' },
      completion,
    );
    expect(text.startsWith('Hello there')).toBe(true);
    expect(text).toHaveLength(50_000);
    expect(calls).toEqual([
      { model: 'qwen3:8b', url: 'http://localhost:11434/v1' },
    ]);
  });

  it('asks Claude Code with no tools, settings or saved session', async () => {
    const calls: Record<string, unknown>[] = [];
    const ai = new AiService({
      db: database.db,
      claude: claudeSaying('Sure.', { calls }),
    });
    const text = await ai.complete(
      { provider: 'claude', model: 'claude-haiku-5-5' },
      completion,
    );
    expect(text).toBe('Sure.');
    expect(calls[0]).toMatchObject({
      model: 'claude-haiku-5-5',
      systemPrompt: 'Be brief.',
      tools: [],
      settingSources: [],
      strictMcpConfig: true,
      mcpServers: {},
      persistSession: false,
    });
  });

  it('signs Claude Code in as the default identity, and never falls back', async () => {
    const calls: Record<string, unknown>[] = [];
    let overlay: Record<string, string | undefined> | undefined = {
      CLAUDE_CONFIG_DIR: '/home/ada/.claude-work',
    };
    const ai = new AiService({
      db: database.db,
      claude: claudeSaying('Sure.', { calls }),
      signIn: () => overlay,
    });
    const choice = { provider: 'claude', model: 'claude-haiku-5-5' } as const;
    await ai.complete(choice, completion);
    expect(calls[0]).toMatchObject({
      env: { CLAUDE_CONFIG_DIR: '/home/ada/.claude-work' },
    });
    overlay = undefined;
    await expect(ai.complete(choice, completion)).rejects.toThrow(
      'The Claude Code connection of your default identity was removed',
    );
    expect(calls).toHaveLength(1);
  });

  it('streams each piece of text as it comes, from either provider', async () => {
    const local: string[] = [];
    await new AiService({
      db: database.db,
      model: replying(['Hel', 'lo']),
    }).complete(
      { provider: 'local', model: 'qwen3:8b' },
      { ...completion, onText: (text) => local.push(text) },
    );
    expect(local).toEqual(['Hel', 'lo']);

    const calls: Record<string, unknown>[] = [];
    const claude = claudeSaying('Hello', { calls });
    const pieces: string[] = [];
    const streamed: ClaudeAccess = {
      ...claude,
      query: (input) => {
        const rest = claude.query(input);
        async function* run() {
          for (const text of ['Hel', 'lo'])
            yield {
              type: 'stream_event',
              event: {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text },
              },
            } as never;
          yield* rest;
        }
        return run() as never;
      },
    };
    const text = await new AiService({
      db: database.db,
      claude: streamed,
    }).complete(
      { provider: 'claude', model: 'claude-haiku-5-5' },
      { ...completion, onText: (piece) => pieces.push(piece) },
    );
    expect(pieces).toEqual(['Hel', 'lo']);
    expect(text).toBe('Hello');
    expect(calls[0]).toMatchObject({ includePartialMessages: true });
  });

  it("signs Claude Code in as the project's identity", async () => {
    const asked: (string | null)[] = [];
    const ai = new AiService({
      db: database.db,
      claude: claudeSaying('Sure.'),
      signIn: (projectId) => {
        asked.push(projectId);
        return projectId === 'p1' ? undefined : {};
      },
    });
    const choice = { provider: 'claude', model: 'claude-haiku-5-5' } as const;
    await ai.complete(choice, { ...completion, projectId: 'p2' });
    await ai.complete(choice, completion);
    await expect(
      ai.complete(choice, { ...completion, projectId: 'p1' }),
    ).rejects.toThrow(
      "The Claude Code connection of this project's identity was removed",
    );
    expect(asked).toEqual(['p2', null, 'p1']);
  });

  it('refuses a Claude Code that would use an API key', async () => {
    const ai = new AiService({
      db: database.db,
      claude: claudeSaying('Sure.', { apiKeySource: 'ANTHROPIC_API_KEY' }),
    });
    const error = await ai
      .complete({ provider: 'claude', model: 'claude-haiku-5-5' }, completion)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect((error as Error).message).toContain('not your Claude subscription');
  });

  it('says when Claude Code is not installed', async () => {
    const ai = new AiService({
      db: database.db,
      claude: {
        ...claudeSaying(''),
        claudePath: () => Promise.resolve(undefined),
      },
    });
    await expect(
      ai.complete({ provider: 'claude', model: 'claude-opus-5-5' }, completion),
    ).rejects.toThrow('Claude Code is not installed');
  });
});

describe('removedKeys', () => {
  it('says once that older keys were removed', () => {
    const ai = new AiService({ db: database.db });
    expect(ai.removedKeys()).toBe(false);
    database.db
      .insert(workspaceMeta)
      .values({ key: 'ai.removedKeys', value: 'true' })
      .run();
    expect(ai.removedKeys()).toBe(true);
    expect(ai.removedKeys()).toBe(false);
  });
});
