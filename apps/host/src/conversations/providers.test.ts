import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { ConversationMessage } from '@ariadne/contracts';
import { APICallError, simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOpenAI } from '@ai-sdk/openai';
import { AiService, type ModelFactory } from '../ai/ai.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { Settings } from '../settings/store.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { addText, editPage } from '../page-edit.ts';
import { ProjectStore } from '../projects.ts';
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
let projects: ProjectStore;
let tasks: TaskStore;
let memory: Memory;
let comments: CommentStore;
let service: Conversations | undefined;
let changes: ConversationChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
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
function create(
  model: MockLanguageModelV4 | ModelFactory,
  settings?: Settings,
): {
  conversations: Conversations;
  ai: AiService;
  asked: { model: string; url: string }[];
} {
  const asked: { model: string; url: string }[] = [];
  const ai = new AiService({
    db: database.db,
    model: (name, url) => {
      asked.push({ model: name, url });
      return typeof model === 'function' ? model(name, url) : model;
    },
  });
  const artifacts = new ArtifactStore(database.db);
  service = new Conversations({
    settings,
    db: database.db,
    pages,
    projects,
    tasks,
    artifacts,
    comments,
    memory,
    tools: (around) =>
      workspaceServer({
        settings,
        pages,
        projects,
        tasks,
        artifacts,
        comments,
        around,
      }),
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

const LOCAL = { provider: 'local', model: 'qwen3:8b' } as const;

describe('the assistant with a local model', () => {
  it('lists only real settings changes and undoes each without overwriting later choices', async () => {
    const settings = new Settings(
      undefined,
      {
        alertSetting: () => ({ minutes: 5 }),
        setAlertSetting: (setting) => setting,
      },
      () => {},
    );
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [{ name: 'get_settings', input: {} }]),
        step('', [
          {
            name: 'change_setting',
            input: { setting: 'theme', value: 'dark' },
          },
          {
            name: 'change_setting',
            input: { setting: 'accent', value: 'blue' },
          },
          {
            name: 'change_setting',
            input: { setting: 'contrast', value: 'standard' },
          },
        ]),
        step('Done.'),
      ],
    });
    const { conversations } = create(model, settings);
    const reply = replied(conversations);
    conversations.send(ID, 'Use dark mode, blue and standard contrast', {
      ai: LOCAL,
    });
    const message = await reply;
    expect(message.error).toBeNull();
    expect(message.changes.map((c) => c.kind)).toEqual([
      'setting-changed',
      'setting-changed',
    ]);
    expect(message.changes[0]?.ref).toMatchObject({
      kind: 'settings',
      id: 'appearance',
    });
    expect(settings.get()).toMatchObject({ theme: 'dark', accent: 'blue' });
    settings.change({ setting: 'accent', value: 'rose' });
    await conversations.undo(message.changes[0]!.id);
    await expect(conversations.undo(message.changes[1]!.id)).rejects.toThrow(
      'changed since',
    );
    expect(settings.get()).toMatchObject({ theme: 'system', accent: 'rose' });
  });

  it('sets up a project with a page and task in one reply, with separate Undo for each', async () => {
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [
          { name: 'create_project', input: { name: 'Garden', color: 'green' } },
        ]),
        step('', [
          { name: 'create_page', input: { project: 'Garden', title: 'Plan' } },
          {
            name: 'create_task',
            input: { project: 'Garden', title: 'Buy seeds' },
          },
        ]),
        step('Ready.'),
      ],
    });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(
      ID,
      'Set up Garden with a plan and a task to buy seeds',
      { ai: LOCAL },
    );
    const message = await reply;
    expect(message.error).toBeNull();
    const [garden] = projects.list();
    expect(message.changes.map((c) => c.kind)).toEqual([
      'project-created',
      'page-created',
      'task-created',
    ]);
    expect(message.changes[0]!.ref).toEqual({
      kind: 'project',
      id: garden!.id,
      title: 'Garden',
    });
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain(
      garden!.id,
    );
    expect(pages.list()).toMatchObject([
      { projectId: garden!.id, title: 'Plan' },
    ]);
    expect(tasks.list()).toMatchObject([
      { projectId: garden!.id, title: 'Buy seeds' },
    ]);
    await expect(conversations.undo(message.changes[0]!.id)).rejects.toThrow(
      'project is in use',
    );
    for (const change of [...message.changes].reverse())
      await conversations.undo(change.id);
    expect(projects.list()).toEqual([]);
    expect(
      conversations
        .get(ID)
        .messages.at(-1)!
        .changes.every((c) => c.undone),
    ).toBe(true);
  });

  it('undoes a rename and a move without overwriting a later edit', async () => {
    const a = projects.create('First');
    const b = projects.create('Garden', '🌱');
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [
          {
            name: 'update_project',
            input: {
              project: 'Garden',
              name: 'Herbs',
              description: 'Pots',
              icon: '🌿',
              color: 'green',
            },
          },
        ]),
        step('', [
          { name: 'move_project', input: { project: 'Herbs', index: 0 } },
        ]),
        step('', [
          { name: 'update_project', input: { project: b.id, name: 'Herbs' } },
        ]),
        step('Done.'),
      ],
    });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Rename and move Garden', { ai: LOCAL });
    const message = await reply;
    expect(message.changes.map((c) => c.kind)).toEqual([
      'project-updated',
      'project-moved',
    ]);
    expect(projects.list().map((p) => p.id)).toEqual([b.id, a.id]);
    projects.update(b.id, { description: 'Kitchen' });
    await conversations.undo(message.changes[0]!.id);
    expect(projects.get(b.id)).toMatchObject({
      name: 'Garden',
      description: 'Kitchen',
      icon: '🌱',
      color: null,
    });
    await conversations.undo(message.changes[1]!.id);
    expect(projects.list().map((p) => p.id)).toEqual([a.id, b.id]);
  });

  it('refuses to undo an edit or move that was overtaken', async () => {
    const a = projects.create('A');
    const b = projects.create('B');
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [
          { name: 'update_project', input: { project: 'B', name: 'Bee' } },
        ]),
        step('', [
          { name: 'move_project', input: { project: 'Bee', index: 0 } },
        ]),
        step('Done.'),
      ],
    });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Rename and move B', { ai: LOCAL });
    const { changes } = await reply;
    projects.update(b.id, { name: 'Buzz' });
    projects.move(b.id, 1);
    await expect(conversations.undo(changes[0]!.id)).rejects.toThrow(
      'changed since',
    );
    await expect(conversations.undo(changes[1]!.id)).rejects.toThrow(
      'moved since',
    );
    expect(projects.get(b.id).name).toBe('Buzz');
    expect(projects.list()[0]!.id).toBe(a.id);
  });

  it('keeps later moves and refuses to remove a project with new settings', async () => {
    projects.create('A');
    projects.create('B');
    const model = new MockLanguageModelV4({
      doStream: [
        step('', [{ name: 'create_project', input: { name: 'Garden' } }]),
        step('', [
          { name: 'move_project', input: { project: 'Garden', index: 0 } },
        ]),
        step('Done.'),
      ],
    });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Create Garden and move it first', { ai: LOCAL });
    const { changes } = await reply;
    const id = changes[0]!.ref.id;
    projects.move(id, 1);
    await expect(conversations.undo(changes[1]!.id)).rejects.toThrow(
      'moved since',
    );
    expect(projects.list()[1]!.id).toBe(id);
    projects.update(id, { pinned: true });
    await expect(conversations.undo(changes[0]!.id)).rejects.toThrow(
      'project is in use',
    );
    expect(projects.get(id).pinned).toBe(true);
  });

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
    const { conversations, asked } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Add three tasks for the inventory epic', {
      ai: LOCAL,
    });
    const message = await reply;

    expect(asked).toEqual([
      { model: 'qwen3:8b', url: 'http://localhost:11434/v1' },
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
    expect(conversations.get(ID).conversation.ai).toEqual(LOCAL);

    const undone = await conversations.undo(message.changes[0]!.id);
    expect(undone.message.changes[0]!.undone).toBe(true);
    expect(tasks.list().map((task) => task.title)).not.toContain(
      message.changes[0]!.ref.title.replace(/^T-\d+ /, ''),
    );
  });

  it('offers the same tools as Claude, without the hidden ones', async () => {
    const model = new MockLanguageModelV4({ doStream: [step('Hi')] });
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', {
      ai: LOCAL,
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
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'What is on the level page?', { ai: LOCAL });
    const message = await reply;
    expect(message.reads).toEqual([
      { kind: 'page', id: page.id, title: 'Level design' },
    ]);
    expect(message.changes).toEqual([]);
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt)).toContain(
      'Only the user changes a Memory page',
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
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Comment on the weak parts', {
      ai: LOCAL,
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
    const undone = await conversations.undo(message.changes[0]!.id);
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

  it('sends the tools in a form Chat Completions servers take', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = (_url: unknown, init?: { body?: unknown }) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Promise.resolve(new Response('{}', { status: 400 }));
    };
    const { conversations } = create((name, url) =>
      createOpenAI({ baseURL: url, apiKey: 'local', fetch }).chat(name),
    );
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: LOCAL });
    expect((await reply).error).toMatch(/failed|answered/);
    const tools = bodies[0]!['tools'] as { function: { name: string } }[];
    expect(tools.map((t) => t.function.name)).toContain('create_task');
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
    const { conversations } = create(model);
    const reply = replied(conversations);
    conversations.send(ID, 'Make six tasks', { ai: LOCAL });
    const message = await reply;
    expect(message.changes).toHaveLength(5);
    expect(tasks.list()).toHaveLength(5);
  });
});
