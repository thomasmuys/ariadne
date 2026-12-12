import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ConversationMessage } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { FileStore } from '../files/store.ts';
import { PageStore } from '../pages.ts';
import {
  fakeCodex,
  said,
  type CodexTurn,
  type FakeCodexOptions,
  type TurnTools,
} from '../runs/codex-stand-in.ts';
import { TaskStore } from '../tasks/store.ts';
import { Conversations, type ConversationChange } from './conversations.ts';
import { MAX_CALLS } from './reply-tools.ts';

const ID = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e01';
const CODEX = { provider: 'codex' } as const;

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let service: Conversations | undefined;
let changes: ConversationChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  tasks = new TaskStore(database.db);
  changes = [];
});

afterEach(async () => {
  await service?.close();
  service = undefined;
  database.close();
});

/** Conversations whose Codex is a stand-in playing `turn`. */
function create(
  turn: CodexTurn,
  options: FakeCodexOptions & { installed?: boolean } = {},
) {
  const codex = fakeCodex(turn, options);
  const path = options.installed === false ? undefined : '/bin/codex';
  const memory = new Memory({ db: database.db, pages, tasks });
  const artifacts = new ArtifactStore(database.db);
  const comments = new CommentStore(database.db);
  service = new Conversations({
    db: database.db,
    pages,
    tasks,
    artifacts,
    comments,
    files: new FileStore(database.db),
    memory,
    tools: (around) =>
      workspaceServer({ pages, tasks, artifacts, comments, around }),
    ai: {
      reply: () => Promise.reject(new Error('No provider here')),
    },
    query: () => {
      throw new Error('Claude Code is not used for Codex');
    },
    findClaudePath: () => Promise.resolve(undefined),
    codex: {
      path: () => Promise.resolve(path),
      spawn: codex.spawn,
      env: {},
    },
    now: () => new Date('2026-12-10T09:00:00.000Z'),
  });
  service.onChange((change) => changes.push(change));
  return { conversations: service, codex };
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

/** Where the thread Codex started reaches the reply's tools. */
function endpointOf(codex: ReturnType<typeof fakeCodex>): {
  url: string;
  authorization: string;
} {
  const start = codex.sent('thread/start')[0]?.params;
  const config = start?.['config'] as {
    mcp_servers: Record<
      string,
      { url: string; http_headers: { Authorization: string } }
    >;
  };
  const ariadne = config.mcp_servers['ariadne']!;
  return {
    url: ariadne.url,
    authorization: ariadne.http_headers.Authorization,
  };
}

/** Connects to the reply's tools the way Codex does, over HTTP. */
async function connect(
  codex: ReturnType<typeof fakeCodex>,
  authorization = endpointOf(codex).authorization,
): Promise<Client> {
  const client = new Client({ name: 'codex', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpointOf(codex).url), {
      requestInit: { headers: { Authorization: authorization } },
    }),
  );
  return client;
}

/** A call to one of Ariadne's tools, as Codex reports and makes it. */
async function callTool(
  client: Client,
  tools: TurnTools,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const item = { type: 'mcpToolCall', id: `call-${name}`, server: 'ariadne' };
  tools.notify('item/started', { item: { ...item, tool: name } });
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
  };
  tools.notify('item/completed', { item: { ...item, status: 'completed' } });
  return result.content[0]?.text ?? '';
}

describe('the assistant through Codex', () => {
  it('sends attached pictures as data URLs before the question', async () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const picture = new FileStore(database.db).store(png).id;
    const { conversations, codex } = create((_text, tools) =>
      said(tools, 'm1', 'A chart'),
    );
    const reply = replied(conversations);
    conversations.send(ID, 'What is this?', {
      ai: { provider: 'codex' },
      attachments: [{ kind: 'file', id: picture, name: 'chart.png' }],
    });
    await reply;
    const input = codex.sent('turn/start')[0]!.params['input'] as {
      type: string;
      url?: string;
    }[];
    expect(input[0]).toEqual({
      type: 'image',
      url: `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
    });
    expect(input[1]!.type).toBe('text');
  });

  it('reads and changes the workspace through its own MCP endpoint, with undo', async () => {
    pages.create(null, 'Inventory design');
    let endpoint: { url: string; authorization: string } | undefined;
    const { conversations, codex } = create(async (_text, tools) => {
      endpoint = endpointOf(codex);
      const client = await connect(codex);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain('create_task');
      // Hidden tools stay hidden here too.
      expect(listed.tools.map((tool) => tool.name)).not.toContain(
        'delete_page',
      );
      const found = await callTool(client, tools, 'search_pages', {
        query: 'Inventory',
      });
      expect(found).toContain('Inventory design');
      await callTool(client, tools, 'create_task', { title: 'Item slots' });
      await client.close();
      tools.notify('item/agentMessage/delta', {
        itemId: 'm1',
        delta: 'Added ',
      });
      tools.notify('item/agentMessage/delta', {
        itemId: 'm1',
        delta: 'a task.',
      });
      said(tools, 'm1', 'Added a task.');
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Add a task for item slots', { ai: CODEX });
    const message = await reply;

    expect(message.error).toBeNull();
    expect(message.text).toBe('Added a task.');
    expect(tasks.list().map((task) => task.title)).toEqual(['Item slots']);
    expect(message.changes.map((change) => change.kind)).toEqual([
      'task-created',
    ]);
    expect(changes).toContainEqual({
      kind: 'progress',
      conversationId: ID,
      step: 'Creating task “Item slots”',
    });
    expect(changes).toContainEqual({
      kind: 'progress',
      conversationId: ID,
      text: 'a task.',
    });
    expect(conversations.get(ID).conversation.ai).toEqual(CODEX);

    await conversations.undo(message.changes[0]!.id);
    expect(tasks.list()).toEqual([]);

    // The endpoint dies with the reply.
    const late = await fetch(endpoint!.url, {
      method: 'POST',
      headers: { Authorization: endpoint!.authorization },
    }).catch(() => undefined);
    expect(late).toBeUndefined();
  });

  it('starts a thread with only Ariadne’s tools and none of Codex’s own', async () => {
    const { conversations, codex } = create(
      (_text, tools) => said(tools, 'm1', 'Hi'),
      { mcpServers: { github: { url: 'https://example.com/mcp' } } },
    );
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', {
      ai: { provider: 'codex', model: 'gpt-6.2-sol' },
    });
    await reply;

    const start = codex.sent('thread/start')[0]!.params;
    expect(start).toMatchObject({
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      model: 'gpt-6.2-sol',
    });
    expect(start['developerInstructions']).toContain('Ariadne');
    const config = start['config'] as Record<string, Record<string, unknown>>;
    expect(config['mcp_servers']!['github']).toEqual({ enabled: false });
    expect(config['mcp_servers']!['ariadne']).toMatchObject({
      enabled: true,
      default_tools_approval_mode: 'approve',
    });
    expect(config['features']!['shell_tool']).toBe(false);
    expect(config['web_search']).toBe('disabled');
    expect(config['model_provider']).toBe('openai');
    expect(codex.running).toBe(0);
  });

  it('refuses callers without the reply’s token', async () => {
    let status: number | undefined;
    const { conversations, codex } = create(async (_text, tools) => {
      const { url, authorization } = endpointOf(codex);
      status = (
        await fetch(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer not-it' },
        })
      ).status;
      // A web page sends an Origin header.
      const fromPage = await fetch(url, {
        method: 'POST',
        headers: { Authorization: authorization, Origin: 'https://evil.test' },
      });
      expect(fromPage.status).toBe(403);
      said(tools, 'm1', 'Hi');
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: CODEX });
    await reply;
    expect(status).toBe(401);
  });

  it('caps changes per reply like every other model', async () => {
    const { conversations, codex } = create(async (_text, tools) => {
      const client = await connect(codex);
      for (let i = 0; i < 6; i += 1)
        await callTool(client, tools, 'create_task', { title: `Task ${i}` });
      await client.close();
      said(tools, 'm1', 'Tried six.');
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Add six tasks', { ai: CODEX });
    const message = await reply;
    expect(message.changes).toHaveLength(5);
    expect(tasks.list()).toHaveLength(5);
  });

  it('refuses to answer with an API key, before starting a thread', async () => {
    const { conversations, codex } = create(() => {}, {
      account: { type: 'apiKey' },
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: CODEX });
    const message = await reply;
    expect(message.error).toContain('API key');
    expect(codex.sent('thread/start')).toEqual([]);
  });

  it('says when Codex is not installed', async () => {
    const { conversations, codex } = create(() => {}, { installed: false });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: CODEX });
    const message = await reply;
    expect(message.error).toContain('Codex is not installed');
    expect(codex.processes).toBe(0);
  });

  it('refuses to go on when Codex cannot list its own tools', async () => {
    const { conversations, codex } = create(() => {}, { mcpServers: false });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: CODEX });
    const message = await reply;
    expect(message.error).toContain('Update Codex');
    expect(codex.sent('thread/start')).toEqual([]);
  });

  it('says why when Codex fails or exits', async () => {
    const failed = create(() => {}, { status: 'failed' });
    let reply = replied(failed.conversations);
    failed.conversations.send(ID, 'Hello', { ai: CODEX });
    expect((await reply).error).toContain('Codex is not signed in');
    await failed.conversations.close();

    const crashed = create(async (_text, tools) => {
      tools.notify('item/agentMessage/delta', { itemId: 'm1', delta: 'Half' });
      // The stand-in delivers notifications on the next turn.
      await new Promise<void>((resolve) => setImmediate(resolve));
      tools.crash(3, 'boom\nout of memory');
    });
    reply = replied(crashed.conversations);
    crashed.conversations.send(ID, 'Hello again', { ai: CODEX });
    expect(await reply).toMatchObject({
      text: 'Half',
      error: 'Codex stopped with code 3: out of memory.',
    });
  });

  it('stops answering tool calls past the cap', async () => {
    let last = '';
    const { conversations, codex } = create(async (_text, tools) => {
      const client = await connect(codex);
      for (let i = 0; i <= MAX_CALLS; i += 1)
        last = await callTool(client, tools, 'list_pages', {});
      await client.close();
      said(tools, 'm1', 'Listed.');
    });
    const reply = replied(conversations);
    conversations.send(ID, 'List pages a lot', { ai: CODEX });
    await reply;
    expect(last).toContain('most tool calls');
  });

  it('stops Codex when the user stops the reply', async () => {
    let started: () => void = () => {};
    const working = new Promise<void>((resolve) => (started = resolve));
    const { conversations, codex } = create(async (_text, tools) => {
      tools.notify('item/agentMessage/delta', { itemId: 'm1', delta: 'Lo' });
      started();
      await new Promise(() => {});
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: CODEX });
    await working;
    await conversations.stop(ID);
    const message = await reply;
    expect(message.error).toBe('Stopped.');
    expect(codex.killed).toBeGreaterThan(0);
    expect(codex.running).toBe(0);
  });
});
