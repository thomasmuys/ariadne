import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { ConversationMessage } from '@ariadne/contracts';
import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { AiService, type ModelFactory } from '../ai/ai.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { addText, editPage } from '../page-edit.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { Conversations, type ConversationChange } from './conversations.ts';
import { NO_TOOLS_TEXT } from './provider-reply.ts';

const ID = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e01';

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** One model call that says `text` and then calls `calls`, if any. */
function step(
  text: string,
  calls: { name: string; input: unknown }[] = [],
): { stream: ReadableStream<LanguageModelV4StreamPart> } {
  const chunks: LanguageModelV4StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    ...(text
      ? ([
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: text },
          { type: 'text-end', id: 't' },
        ] as const)
      : []),
    ...calls.map((call, i) => ({
      type: 'tool-call' as const,
      toolCallId: `call-${i}`,
      toolName: call.name,
      input: JSON.stringify(call.input),
    })),
    {
      type: 'finish',
      finishReason: {
        unified: calls.length > 0 ? 'tool-calls' : 'stop',
        raw: 'x',
      },
      usage,
    },
  ];
  return { stream: simulateReadableStream({ chunks }) };
}

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let memory: Memory;
let comments: CommentStore;
let service: Conversations | undefined;
let changes: ConversationChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  memory = new Memory({ db: database.db, pages, tasks });
  comments = new CommentStore(database.db);
  changes = [];
});

afterEach(async () => {
  await service?.close();
  service = undefined;
  database.close();
});

/** Conversations that answer with `model` for every provider. */
function create(model: MockLanguageModelV4 | ModelFactory): {
  conversations: Conversations;
  ai: AiService;
  asked: { provider: string; model: string; access: string }[];
} {
  const asked: { provider: string; model: string; access: string }[] = [];
  const ai = new AiService({
    db: database.db,
    model: (provider, name, access) => {
      asked.push({ provider, model: name, access });
      return typeof model === 'function'
        ? model(provider, name, access)
        : model;
    },
  });
  const artifacts = new ArtifactStore(database.db);
  service = new Conversations({
    db: database.db,
    pages,
    tasks,
    artifacts,
    comments,
    memory,
    tools: (around) =>
      workspaceServer({ pages, tasks, artifacts, comments, around }),
    ai,
    query: () => {
      throw new Error('Claude Code is not used for providers');
    },
    findClaudePath: () => Promise.resolve(undefined),
    now: () => new Date('2026-12-10T09:00:00.000Z'),
  });
  service.onChange((change) => changes.push(change));
  return { conversations: service, ai, asked };
}

function replied(conversations: Conversations): Promise<ConversationMessage> {
  return new Promise((resolve) => {
    const stop = conversations.onChange((change) => {
      if (change.kind === 'message' && change.message.role === 'assistant') {
        stop();
        resolve(change.message);
      }
    });
  });
}

const OPENAI = { provider: 'openai', model: 'gpt-6.2-astra' } as const;

describe('the assistant with a provider key or a local model', () => {
  it('adds tasks with the workspace tools, each of which can be undone', async () => {
    const epic = tasks.add('Inventory', { kind: 'epic' });
    const model = new MockLanguageModelV4({
      doStream: [
        step('Adding them.', [
          {
            name: 'create_task',
            input: { title: 'Item slots', parent: epic.key },
          },
          {
            name: 'create_task',
            input: { title: 'Stack sizes', parent: epic.key },
          },
          { name: 'create_task', input: { title: 'Drop items' } },
        ]),
        step('Done: three tasks under Inventory.'),
      ],
    });
    const { conversations, ai, asked } = create(model);
    ai.setKey('openai', 'sk-openai-secret');
    const reply = replied(conversations);
    conversations.send(ID, 'Add three tasks for the inventory epic', {
      ai: OPENAI,
    });
    const message = await reply;

    expect(asked).toEqual([
      {
        provider: 'openai',
        model: 'gpt-6.2-astra',
        access: 'sk-openai-secret',
      },
    ]);
    expect(message.error).toBeNull();
    expect(message.text).toBe(
      'Adding them.\n\nDone: three tasks under Inventory.',
    );
    const added = tasks.list().filter((task) => task.kind === 'task');
    expect(added.map((task) => task.title).sort()).toEqual([
      'Drop items',
      'Item slots',
      'Stack sizes',
    ]);
    expect(message.changes.map((change) => change.kind)).toEqual([
      'task-created',
      'task-created',
      'task-created',
    ]);
    // Steps show while it works, like for Claude.
    expect(changes).toContainEqual({
      kind: 'progress',
      conversationId: ID,
      step: 'Creating task “Item slots”',
    });
    expect(conversations.get(ID).conversation.ai).toEqual(OPENAI);

    const undone = conversations.undo(message.changes[0]!.id);
    expect(undone.message.changes[0]!.undone).toBe(true);
    expect(tasks.list().map((task) => task.title)).not.toContain(
      message.changes[0]!.ref.title.replace(/^T-\d+ /, ''),
    );
  });

  it('offers the same tools as Claude, without the hidden ones', async () => {
    const model = new MockLanguageModelV4({ doStream: [step('Hi')] });
    const { conversations, ai } = create(model);
    ai.setKey('google', 'google-key');
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', {
      ai: { provider: 'google', model: 'gemini-4-neon' },
    });
    await reply;
    const offered = (model.doStreamCalls[0]!.tools ?? []).map((t) => t.name);
    expect(offered).toEqual(
      expect.arrayContaining([
        'search_pages',
        'read_page',
        'create_page',
        'append_to_page',
        'create_task',
        'update_task',
        'create_artifact',
        'add_comment',
        'reply_to_comment',
        'suggest_memory',
      ]),
    );
    expect(offered).not.toContain('delete_page');
    expect(offered).not.toContain('resolve_comment');
    // The same instructions Claude gets, and the question.
    const prompt = JSON.stringify(model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain('You are the assistant in Ariadne');
    expect(prompt).toContain('Hello');
  });

  it('lists the pages a reply read, and keeps it off the Memory page', async () => {
    const page = pages.create(null, 'Level design');
    memory.add('Games use Godot.');
    const memoryPage = memory.forPrompt()!.pageId;
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [
          { name: 'read_page', input: { id: page.id } },
          {
            name: 'append_to_page',
            input: { id: memoryPage, markdown: 'Likes Unity.' },
          },
          {
            name: 'add_comment',
            input: { page_id: memoryPage, quote: 'Godot', body: 'Sure?' },
          },
        ]),
        step('Read it.'),
      ],
    });
    const { conversations, ai } = create(model);
    ai.setKey('openai', 'sk-openai-secret');
    const reply = replied(conversations);
    conversations.send(ID, 'What is on the level page?', { ai: OPENAI });
    const message = await reply;
    expect(message.reads).toEqual([
      { kind: 'page', id: page.id, title: 'Level design' },
    ]);
    expect(message.changes).toEqual([]);
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain(
      'Only the user changes their Memory page',
    );
  });

  it('comments on the page it is asked beside, and undoes one', async () => {
    const page = pages.create(null, 'Pitch');
    editPage(pages, page.id, (doc) =>
      addText(doc, 'We are the best.\nNumbers later.', 'end'),
    );
    const comment = (quote: string, body: string) => ({
      name: 'add_comment',
      input: { page_id: page.id, quote, body },
    });
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [
          comment('the best', 'Say why.'),
          comment('Numbers later', 'Give one number now.'),
          ...Array.from({ length: 4 }, (_, i) =>
            comment('We are', `Extra ${i + 1}`),
          ),
        ]),
        step('Left five comments.'),
      ],
    });
    const { conversations, ai } = create(model);
    ai.setKey('openai', 'sk-openai-secret');
    const reply = replied(conversations);
    conversations.send(ID, 'Comment on the weak parts', {
      ai: OPENAI,
      page: { id: page.id },
    });
    const message = await reply;
    // Five comments at most; the sixth is refused.
    expect(message.changes.map((c) => c.summary)).toEqual([
      'Commented on “the best” in',
      'Commented on “Numbers later” in',
      'Commented on “We are” in',
      'Commented on “We are” in',
      'Commented on “We are” in',
    ]);
    expect(message.changes[0]).toMatchObject({
      kind: 'comment-added',
      ref: { kind: 'page', id: page.id, title: 'Pitch' },
    });
    expect(comments.list(page.id)).toHaveLength(5);
    const undone = conversations.undo(message.changes[0]!.id);
    expect(undone.message.changes[0]!.undone).toBe(true);
    expect(
      comments.list(page.id).map((thread) => thread.comments[0]!.body),
    ).toEqual(['Give one number now.', 'Extra 1', 'Extra 2', 'Extra 3']);
  });

  it('answers without tools when a local model refuses them, and says so', async () => {
    const refusal = new APICallError({
      message: 'registry.ollama.ai/library/gemma does not support tools',
      url: 'http://localhost:11434/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 400,
      isRetryable: false,
    });
    let calls = 0;
    const model = new MockLanguageModelV4({
      doStream: () => {
        calls += 1;
        if (calls === 1) return Promise.reject(refusal);
        return Promise.resolve(step('Here is what I know.'));
      },
    });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', {
      ai: { provider: 'local', model: 'gemma3:4b' },
    });
    const message = await reply;
    expect(message.error).toBeNull();
    expect(message.text).toBe(`${NO_TOOLS_TEXT}Here is what I know.`);
    expect(model.doStreamCalls[1]!.tools ?? []).toEqual([]);
  });

  it('asks for a key that is not set, without calling the model', async () => {
    const model = new MockLanguageModelV4({ doStream: [step('Hi')] });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: OPENAI });
    expect((await reply).error).toBe(
      'Add your OpenAI key first, in Settings under AI.',
    );
    expect(model.doStreamCalls).toEqual([]);
  });

  it("sends the tools in a form OpenAI's and Google's APIs take", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = (_url: unknown, init?: { body?: unknown }) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Promise.resolve(new Response('{}', { status: 400 }));
    };
    const { conversations, ai } = create((provider, name, key) =>
      provider === 'google'
        ? createGoogleGenerativeAI({ apiKey: key, fetch })(name)
        : createOpenAI({ apiKey: key, fetch })(name),
    );
    ai.setKey('openai', 'sk-openai-secret');
    ai.setKey('google', 'google-key');
    for (const [id, choice] of [
      [ID, OPENAI],
      [crypto.randomUUID(), { provider: 'google', model: 'gemini-4-neon' }],
    ] as const) {
      const reply = replied(conversations);
      conversations.send(id, 'Hello', { ai: choice });
      expect((await reply).error).toMatch(/failed/);
    }
    const [openai, google] = bodies;
    const openaiTools = openai!['tools'] as {
      name: string;
      parameters: object;
    }[];
    expect(openaiTools.map((t) => t.name)).toContain('create_task');
    const googleTools = (
      google!['tools'] as { functionDeclarations: { name: string }[] }[]
    )[0]!.functionDeclarations;
    expect(googleTools.map((t) => t.name)).toContain('create_task');
    // Gemini refuses JSON Schema's meta keys.
    expect(JSON.stringify(googleTools)).not.toContain('$schema');
  });

  it('caps task changes per reply, as for Claude', async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        step(
          '',
          Array.from({ length: 6 }, (_, i) => ({
            name: 'create_task',
            input: { title: `Task ${i + 1}` },
          })),
        ),
        step('Made five.'),
      ],
    });
    const { conversations, ai } = create(model);
    ai.setKey('openai', 'sk-openai-secret');
    const reply = replied(conversations);
    conversations.send(ID, 'Make six tasks', { ai: OPENAI });
    const message = await reply;
    expect(message.changes).toHaveLength(5);
    expect(tasks.list()).toHaveLength(5);
  });
});
