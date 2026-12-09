import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService, describeError, type ModelFactory } from './ai.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { RpcError } from './rpc.ts';

let database: OpenedDatabase;

beforeEach(() => {
  database = openDatabase(':memory:');
});
afterEach(() => database.close());

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};

function replying(
  words: string[],
  { delayMs = 0, calls = [] as unknown[] } = {},
): ModelFactory {
  return (provider, model, key) => {
    calls.push({ provider, model, key });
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
      doStream: async () => ({
        stream: simulateReadableStream({ chunks, chunkDelayInMs: delayMs }),
      }),
    });
  };
}

function collect() {
  const events: { event: string; data: Record<string, unknown> }[] = [];
  let finished: () => void = () => {};
  const done = new Promise<void>((resolve) => (finished = resolve));
  const send = (event: { event: string; data: Record<string, unknown> }) => {
    events.push(event);
    if (event.event === 'ai.finished') finished();
  };
  return { events, done, send };
}

const CHAT = '11111111-1111-4111-8111-111111111111';

describe('AiService', () => {
  it('stores keys without ever returning them', () => {
    const ai = new AiService({ db: database.db });
    expect(ai.providers()).toEqual([
      { id: 'anthropic', hasKey: false, keyHint: null },
      { id: 'openai', hasKey: false, keyHint: null },
      { id: 'google', hasKey: false, keyHint: null },
    ]);
    expect(ai.setKey('openai', 'sk-test-1234abcd')).toEqual({
      id: 'openai',
      hasKey: true,
      keyHint: 'abcd',
    });
    ai.setKey('openai', 'sk-test-5678wxyz');
    expect(ai.providers()[1]).toEqual({
      id: 'openai',
      hasKey: true,
      keyHint: 'wxyz',
    });
    expect(ai.setKey('openai', null).hasKey).toBe(false);
    expect(ai.providers()[1]?.hasKey).toBe(false);
  });

  it('streams a reply with the stored key', async () => {
    const calls: unknown[] = [];
    const ai = new AiService({
      db: database.db,
      model: replying(['Hel', 'lo'], { calls }),
    });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      'owner',
      send,
    );
    await done;
    expect(calls).toEqual([
      {
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        key: 'sk-ant-secret-key',
      },
    ]);
    expect(events.map((e) => [e.event, e.data])).toEqual([
      ['ai.delta', { chatId: CHAT, text: 'Hel' }],
      ['ai.delta', { chatId: CHAT, text: 'lo' }],
      ['ai.finished', { chatId: CHAT }],
    ]);
  });

  it('asks for a key before calling a provider', () => {
    const ai = new AiService({ db: database.db, model: replying(['x']) });
    expect(() =>
      ai.chat(
        {
          chatId: CHAT,
          provider: 'google',
          model: 'gemini-4-neon',
          messages: [{ role: 'user', content: 'Hi' }],
        },
        'owner',
        () => {},
      ),
    ).toThrow(new RpcError('bad_request', 'Add a Google key first'));
  });

  it('lets only the owner cancel, and cancels when the owner leaves', async () => {
    const ai = new AiService({
      db: database.db,
      model: replying(['a', 'b', 'c', 'd'], { delayMs: 50 }),
    });
    ai.setKey('openai', 'sk-test-1234abcd');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'openai',
        model: 'gpt-6.2-sol',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      'owner',
      send,
    );
    expect(ai.cancel(CHAT, 'someone else')).toBe(false);
    ai.cancelAll('owner');
    await done;
    expect(events.at(-1)?.data).toEqual({ chatId: CHAT, cancelled: true });
    expect(events.filter((e) => e.event === 'ai.delta').length).toBeLessThan(4);
  });

  it('reports a failed reply in words, without the key', async () => {
    const ai = new AiService({
      db: database.db,
      model: () =>
        new MockLanguageModelV4({
          doStream: async () => {
            throw new APICallError({
              message: 'bad key sk-test-1234abcd',
              url: 'https://api.example',
              requestBodyValues: {},
              statusCode: 500,
              isRetryable: false,
            });
          },
        }),
    });
    ai.setKey('openai', 'sk-test-1234abcd');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'openai',
        model: 'gpt-6.2-sol',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      'owner',
      send,
    );
    await done;
    expect(events.at(-1)?.data).toEqual({
      chatId: CHAT,
      error: 'OpenAI failed: bad key …',
    });
  });

  it('never prints the key or the prompt to the log', async () => {
    const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ai = new AiService({
        db: database.db,
        model: () =>
          new MockLanguageModelV4({
            doStream: async () => {
              throw new APICallError({
                message: 'bad key sk-test-1234abcd',
                url: 'https://api.example',
                requestBodyValues: { prompt: 'private prompt' },
                statusCode: 500,
                isRetryable: false,
              });
            },
          }),
      });
      ai.setKey('openai', 'sk-test-1234abcd');
      const { done, send } = collect();
      ai.chat(
        {
          chatId: CHAT,
          provider: 'openai',
          model: 'gpt-6.2-sol',
          messages: [{ role: 'user', content: 'private prompt' }],
        },
        'owner',
        send,
      );
      await done;
      const logged = JSON.stringify([
        ...printed.mock.calls,
        ...warned.mock.calls,
      ]);
      expect(logged).not.toContain('sk-test-1234abcd');
      expect(logged).not.toContain('private prompt');
    } finally {
      printed.mockRestore();
      warned.mockRestore();
    }
  });

  it('gives up on a provider that stops sending', async () => {
    const ai = new AiService({
      db: database.db,
      model: () =>
        new MockLanguageModelV4({
          doStream: async () => ({
            stream: new ReadableStream({ start() {} }),
          }),
        }),
      timeouts: { firstChunkMs: 50, chunkMs: 50 },
    });
    ai.setKey('google', 'gk-test-1234abcd');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'google',
        model: 'gemini-4-neon',
        messages: [{ role: 'user', content: 'Hi' }],
      },
      'owner',
      send,
    );
    await done;
    expect(events.at(-1)?.data).toEqual({
      chatId: CHAT,
      error: 'Google stopped responding. Try again.',
    });
    // The slot is free again.
    expect(ai.cancel(CHAT, 'owner')).toBe(false);
  });

  it('explains refused keys and unknown models', () => {
    const failure = (statusCode: number) =>
      new APICallError({
        message: 'x',
        url: 'https://api.example',
        requestBodyValues: {},
        statusCode,
      });
    expect(describeError(failure(401), 'anthropic', 'k')).toBe(
      'Anthropic refused the key. Check it in AI settings.',
    );
    expect(describeError(failure(404), 'google', 'k')).toBe(
      'Google does not know that model.',
    );
  });
});
