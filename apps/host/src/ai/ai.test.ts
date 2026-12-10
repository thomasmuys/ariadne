import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService, describeError, type ModelFactory } from './ai.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { RpcError } from '../rpc.ts';
import { pageText } from '../search.ts';
import { TaskStore } from '../tasks/store.ts';
import { AI_ORIGIN } from '../origins.ts';
import * as Y from 'yjs';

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

  it("sends the user's Memory page with the panel's instructions", async () => {
    const model = replying(['Ok'])(
      'anthropic',
      'm',
      'k',
    ) as MockLanguageModelV4;
    const ai = new AiService({
      db: database.db,
      model: () => model,
      memory: { prompt: () => '<memory>Their games use Godot.</memory>' },
    });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        system: 'Help with the open page.',
        messages: [{ role: 'user', content: 'Which engine?' }],
      },
      'owner',
      send,
    );
    await done;
    expect(model.doStreamCalls[0]!.prompt[0]).toEqual({
      role: 'system',
      content:
        'Help with the open page.\n\n<memory>Their games use Godot.</memory>',
    });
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

  it('lets the model edit the open page, and says so', async () => {
    const pages = new PageStore(database.db);
    const page = pages.create(null, 'Plan');
    const doc = new Y.Doc();
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('We ship on Friday.')]);
    doc.getXmlFragment('content').push([p]);
    pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc));
    const changes: unknown[] = [];
    pages.onChange((change) => changes.push(change.kind));

    const step = (parts: LanguageModelV4StreamPart[], reason: string) => ({
      stream: simulateReadableStream({
        chunks: [
          ...parts,
          {
            type: 'finish' as const,
            finishReason: { unified: reason as 'stop', raw: reason },
            usage,
          },
        ],
      }),
    });
    const model = new MockLanguageModelV4({
      doStream: [
        step(
          [
            { type: 'text-start', id: 'a' },
            { type: 'text-delta', id: 'a', delta: 'On it.' },
            { type: 'text-end', id: 'a' },
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'replace_text',
              input: JSON.stringify({
                find: 'Friday',
                replace: 'Monday',
              }),
            },
          ],
          'tool-calls',
        ),
        step(
          [
            { type: 'text-start', id: 'b' },
            { type: 'text-delta', id: 'b', delta: 'Done.' },
            { type: 'text-end', id: 'b' },
          ],
          'stop',
        ),
      ],
    });
    const ai = new AiService({ db: database.db, model: () => model, pages });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        messages: [{ role: 'user', content: 'Move it to Monday' }],
        pageId: page.id,
      },
      'owner',
      send,
    );
    await done;
    expect(events.map((e) => [e.event, e.data])).toEqual([
      ['ai.delta', { chatId: CHAT, text: 'On it.' }],
      ['ai.note', { chatId: CHAT, text: 'Rewrote “Friday” in “Plan”' }],
      ['ai.delta', { chatId: CHAT, text: '\n\nDone.' }],
      ['ai.finished', { chatId: CHAT }],
    ]);
    const stored = new Y.Doc();
    Y.applyUpdate(stored, pages.load(page.id));
    expect(pageText(stored)).toBe('We ship on Monday.');
    // The page as it was is kept as a version before the AI changes it.
    expect(changes).toEqual(['update', 'versions']);
    // The model saw what the tool did.
    const second = model.doStreamCalls[1]!.prompt.at(-1);
    expect(JSON.stringify(second)).toContain('Rewrote');
  });

  it('creates tasks from the open page, and says so', async () => {
    const pages = new PageStore(database.db);
    const tasks = new TaskStore(database.db);
    const project = new ProjectStore(database.db, pages, tasks).create('Game');
    const page = pages.create(null, 'Meeting notes', undefined, project.id);
    const changes: unknown[] = [];
    tasks.onChange((change) => changes.push([change.kind, change.origin]));

    const step = (parts: LanguageModelV4StreamPart[], reason: string) => ({
      stream: simulateReadableStream({
        chunks: [
          ...parts,
          {
            type: 'finish' as const,
            finishReason: { unified: reason as 'stop', raw: reason },
            usage,
          },
        ],
      }),
    });
    const model = new MockLanguageModelV4({
      doStream: [
        step(
          [
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'create_task',
              input: JSON.stringify({
                title: 'Send the budget to Sam',
                description: 'Before Friday.\nInclude travel.',
                priority: 'high',
                dueDate: '2026-12-11',
                labels: ['Finance'],
              }),
            },
          ],
          'tool-calls',
        ),
        step(
          [
            { type: 'text-start', id: 'b' },
            { type: 'text-delta', id: 'b', delta: 'Added it.' },
            { type: 'text-end', id: 'b' },
          ],
          'stop',
        ),
      ],
    });
    const ai = new AiService({
      db: database.db,
      model: () => model,
      pages,
      tasks,
    });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { events, done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        messages: [{ role: 'user', content: 'Make tasks from this' }],
        pageId: page.id,
      },
      'owner',
      send,
    );
    await done;
    expect(events.map((e) => [e.event, e.data])).toEqual([
      [
        'ai.note',
        {
          chatId: CHAT,
          text: 'Created task T-1 “Send the budget to Sam”, high priority, due 2026-12-11, labelled Finance',
        },
      ],
      ['ai.delta', { chatId: CHAT, text: 'Added it.' }],
      ['ai.finished', { chatId: CHAT }],
    ]);
    const [task] = tasks.list();
    expect(task).toMatchObject({
      key: 'T-1',
      projectId: project.id,
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-11',
      labels: [tasks.findLabel('Finance')!.id],
    });
    const description = new Y.Doc();
    Y.applyUpdate(description, tasks.load(task!.id));
    expect(pageText(description)).toBe('Before Friday.\nInclude travel.');
    // Open task lists hear about both changes as the AI's.
    expect(changes).toEqual([
      ['list', AI_ORIGIN],
      ['description', AI_ORIGIN],
    ]);
  });

  it('creates at most five tasks in one reply', async () => {
    const pages = new PageStore(database.db);
    const tasks = new TaskStore(database.db);
    const page = pages.create(null, 'Injected');
    const calls = Array.from({ length: 7 }, (_, i) => ({
      type: 'tool-call' as const,
      toolCallId: `call-${i}`,
      toolName: 'create_task',
      input: JSON.stringify({ title: `Task ${i}` }),
    }));
    const model = new MockLanguageModelV4({
      doStream: [
        {
          stream: simulateReadableStream({
            chunks: [
              ...calls,
              {
                type: 'finish' as const,
                finishReason: { unified: 'tool-calls' as const, raw: 'x' },
                usage,
              },
            ],
          }),
        },
        {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'finish' as const,
                finishReason: { unified: 'stop' as const, raw: 'stop' },
                usage,
              },
            ],
          }),
        },
      ],
    });
    const ai = new AiService({
      db: database.db,
      model: () => model,
      pages,
      tasks,
    });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { done, send } = collect();
    ai.chat(
      {
        chatId: CHAT,
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        messages: [{ role: 'user', content: 'Make tasks' }],
        pageId: page.id,
      },
      'owner',
      send,
    );
    await done;
    expect(tasks.list()).toHaveLength(5);
  });

  it('offers no tools without an open page', async () => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'finish' as const,
              finishReason: { unified: 'stop' as const, raw: 'stop' },
              usage,
            },
          ],
        }),
      }),
    });
    const ai = new AiService({
      db: database.db,
      model: () => model,
      pages: new PageStore(database.db),
    });
    ai.setKey('anthropic', 'sk-ant-secret-key');
    const { done, send } = collect();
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
    expect(model.doStreamCalls[0]!.tools ?? []).toEqual([]);
  });

  it('explains refused keys and unknown models', () => {
    const failure = (statusCode: number) =>
      new APICallError({
        message: 'x',
        url: 'https://api.example',
        requestBodyValues: {},
        statusCode,
      });
    expect(
      describeError(failure(401), { provider: 'anthropic', model: 'm' }, 'k'),
    ).toBe('Anthropic refused the key. Check it in AI settings.');
    expect(
      describeError(failure(404), { provider: 'google', model: 'm' }, 'k'),
    ).toBe('Google does not know that model.');
  });
});

describe('complete', () => {
  const choice = { provider: 'openai' as const, model: 'gpt-6.2-sol' };
  const completion = {
    instructions: 'Be brief.',
    prompt: 'Hi',
    maxOutputTokens: 50,
  };

  it('answers with the whole text, capped', async () => {
    const ai = new AiService({
      db: database.db,
      model: replying(['Hello ', 'there', 'x'.repeat(60_000)]),
    });
    ai.setKey('openai', 'sk-test-1234abcd');
    const text = await ai.complete(choice, completion);
    expect(text.startsWith('Hello there')).toBe(true);
    expect(text).toHaveLength(50_000);
  });

  it('asks for a key first, and never repeats the key in an error', async () => {
    const failing: ModelFactory = () =>
      new MockLanguageModelV4({
        doStream: () => Promise.reject(new Error('bad key sk-test-1234abcd')),
      });
    const ai = new AiService({ db: database.db, model: failing });
    await expect(ai.complete(choice, completion)).rejects.toThrow(
      'Add your OpenAI key first, in Settings under AI.',
    );
    ai.setKey('openai', 'sk-test-1234abcd');
    const error = await ai
      .complete(choice, completion)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(String((error as Error).message)).toContain('OpenAI failed');
    expect(String((error as Error).message)).not.toContain('sk-test-1234abcd');
  });
});
