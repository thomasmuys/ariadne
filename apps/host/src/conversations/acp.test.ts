import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ConversationMessage } from '@ariadne/contracts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { FileStore } from '../files/store.ts';
import { PageStore } from '../pages.ts';
import {
  ANTIGRAVITY,
  COPILOT,
  fakeAcp,
  says,
  type AcpPrompt,
  type FakeAcpOptions,
  type PromptTools,
} from '../runs/acp-stand-in.ts';
import { TaskStore } from '../tasks/store.ts';
import { ariadneTool } from './acp-permission.ts';
import { Conversations, type ConversationChange } from './conversations.ts';

const ID = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e02';
const GEMINI = { provider: 'gemini' } as const;
const AGY = { provider: 'antigravity' } as const;
const COPILOT_CHOICE = { provider: 'copilot' } as const;

let database: OpenedDatabase;
let pages: PageStore;
let tasks: TaskStore;
let files: FileStore;
let service: Conversations | undefined;
let changes: ConversationChange[];
let home: string;

/** Gemini CLI's user settings, signed in as `selectedType`. */
function signedIn(selectedType: string): void {
  mkdirSync(join(home, '.gemini'), { recursive: true });
  writeFileSync(
    join(home, '.gemini', 'settings.json'),
    JSON.stringify({ security: { auth: { selectedType } } }),
  );
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), '{"x":1}');
}

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  files = new FileStore(database.db);
  tasks = new TaskStore(database.db);
  changes = [];
  home = mkdtempSync(join(tmpdir(), 'ariadne-acp-home-'));
  signedIn('oauth-personal');
});

afterEach(async () => {
  await service?.close();
  service = undefined;
  database.close();
  rmSync(home, { recursive: true, force: true });
});

/** Conversations whose ACP agents are a stand-in playing `prompt`. */
function create(
  prompt: AcpPrompt,
  options: FakeAcpOptions & { installed?: boolean } = {},
) {
  const agent = fakeAcp(prompt, options);
  const memory = new Memory({ db: database.db, pages, tasks });
  const artifacts = new ArtifactStore(database.db);
  const comments = new CommentStore(database.db);
  service = new Conversations({
    db: database.db,
    pages,
    tasks,
    artifacts,
    comments,
    files,
    memory,
    tools: (around) =>
      workspaceServer({ pages, tasks, artifacts, comments, around }),
    ai: { reply: () => Promise.reject(new Error('No provider here')) },
    query: () => {
      throw new Error('Claude Code is not used here');
    },
    findClaudePath: () => Promise.resolve(undefined),
    acp: {
      find:
        options.installed === false
          ? () => Promise.resolve(undefined)
          : agent.find,
      spawn: agent.spawn,
      home,
      openTimeoutMs: 500,
    },
    now: () => new Date('2026-12-10T09:00:00.000Z'),
  });
  service.onChange((change) => changes.push(change));
  return { conversations: service, agent };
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

async function ask(
  conversations: Conversations,
  ai:
    | typeof GEMINI
    | typeof AGY
    | { provider: 'copilot' | 'gemini'; model?: string } = GEMINI,
  text = 'Hello',
): Promise<ConversationMessage> {
  const reply = replied(conversations);
  conversations.send(ID, text, { ai });
  return reply;
}

/** The MCP server the agent was given in `session/new`. */
function endpointOf(agent: ReturnType<typeof fakeAcp>): {
  name: string;
  url: string;
  authorization: string;
} {
  const params = agent.sent('session/new')[0]!.params;
  const [server] = params['mcpServers'] as {
    type: string;
    name: string;
    url: string;
    headers: { name: string; value: string }[];
  }[];
  expect(server!.type).toBe('http');
  // A name of the reply's own, which no server the user set up can have.
  expect(server!.name).toMatch(/^ariadne_[0-9a-f]{8}$/);
  return {
    name: server!.name,
    url: server!.url,
    authorization: server!.headers.find((h) => h.name === 'Authorization')!
      .value,
  };
}

async function connect(agent: ReturnType<typeof fakeAcp>): Promise<Client> {
  const { url, authorization } = endpointOf(agent);
  const client = new Client({ name: 'gemini', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: authorization } },
    }),
  );
  return client;
}

/** Calls one of Ariadne's tools the way the agent does, reporting it first. */
async function callTool(
  client: Client,
  tools: PromptTools,
  name: string,
  args: Record<string, unknown>,
  server: string,
): Promise<string> {
  tools.update({
    sessionUpdate: 'tool_call',
    toolCallId: `call-${name}`,
    title: `${name} (${server} MCP Server)`,
    kind: 'other',
    status: 'in_progress',
  });
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
  };
  return result.content[0]?.text ?? '';
}

describe('the assistant through Gemini CLI and Antigravity CLI', () => {
  it('reads and changes the workspace through its own MCP endpoint, with undo', async () => {
    const page = pages.create(null, 'Inventory design');
    let endpoint: ReturnType<typeof endpointOf> | undefined;
    const { conversations, agent } = create(async (_text, tools) => {
      endpoint = endpointOf(agent);
      const server = endpoint.name;
      const client = await connect(agent);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain('create_task');
      expect(listed.tools.map((tool) => tool.name)).not.toContain(
        'delete_page',
      );
      says(tools, 'Looking.');
      expect(
        await callTool(
          client,
          tools,
          'search_pages',
          { query: 'Inventory' },
          server,
        ),
      ).toContain('Inventory design');
      await callTool(client, tools, 'read_page', { id: page.id }, server);
      await callTool(
        client,
        tools,
        'create_task',
        { title: 'Item slots' },
        server,
      );
      await client.close();
      says(tools, 'Added a task.');
    });
    const message = await ask(conversations, GEMINI, 'Add a task');

    expect(message.error).toBeNull();
    expect(message.text).toBe('Looking.\n\nAdded a task.');
    expect(tasks.list().map((task) => task.title)).toEqual(['Item slots']);
    expect(message.changes.map((change) => change.kind)).toEqual([
      'task-created',
    ]);
    expect(message.reads.map((ref) => ref.title)).toEqual(['Inventory design']);
    expect(changes).toContainEqual({
      kind: 'progress',
      conversationId: ID,
      step: 'Creating task “Item slots”',
    });
    expect(conversations.get(ID).conversation.ai).toEqual(GEMINI);

    await conversations.undo(message.changes[0]!.id);
    expect(tasks.list()).toEqual([]);

    // The endpoint dies with the reply, and so does the agent.
    const late = await fetch(endpoint!.url, {
      method: 'POST',
      headers: { Authorization: endpoint!.authorization },
    }).catch(() => undefined);
    expect(late).toBeUndefined();
    expect(agent.killed).toBeGreaterThan(0);
  });

  it('starts Gemini CLI with only Ariadne’s tools, in an empty folder', async () => {
    const { conversations, agent } = create((_text, tools) =>
      says(tools, 'Hi'),
    );
    await ask(conversations);

    const { program, env } = agent.started[0]!;
    const args = program.args;
    expect(args).toEqual(
      expect.arrayContaining([
        '--acp',
        '--skip-trust',
        '--allowed-mcp-server-names',
        endpointOf(agent).name,
        '--policy',
      ]),
    );
    expect(env['GEMINI_CLI_NO_RELAUNCH']).toBe('true');
    const cwd = agent.sent('session/new')[0]!.params['cwd'] as string;
    // The policy file lies outside the folder the agent works in.
    const policy = args[args.indexOf('--policy') + 1]!;
    expect(policy.startsWith(cwd)).toBe(false);
    // The system prompt goes first, the question last.
    const prompt = agent.sent('session/prompt')[0]!.params['prompt'] as {
      text: string;
    }[];
    expect(prompt[0]!.text).toContain('Ariadne');
    expect(prompt.at(-1)!.text).toContain('Hello');
  });

  it('sends pictures to an agent that takes them, and says so to one that does not', async () => {
    const picture = files.store(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ).id;
    const attachments = [{ kind: 'file' as const, id: picture, name: 'a.png' }];
    const sentTo = async (images: boolean) => {
      const { conversations, agent } = create(
        (_text, tools) => says(tools, 'Hi'),
        { images },
      );
      const reply = replied(conversations);
      conversations.send(ID, 'What is this?', { ai: GEMINI, attachments });
      await reply;
      await conversations.close();
      return agent.sent('session/prompt')[0]!.params['prompt'] as {
        type: string;
        text?: string;
        mimeType?: string;
      }[];
    };
    expect((await sentTo(true))[1]).toMatchObject({
      type: 'image',
      mimeType: 'image/png',
    });
    expect((await sentTo(false))[1]!.text).toContain('takes no pictures');
  });

  it('starts Antigravity CLI with a worker per session for HTTP MCP servers', async () => {
    const { conversations, agent } = create(
      (_text, tools) => says(tools, 'Hi'),
      ANTIGRAVITY,
    );
    const message = await ask(conversations, AGY);
    expect(message.error).toBeNull();
    expect(agent.started[0]!.program.args).toEqual([
      'g.js',
      'acp',
      '--process-per-session',
    ]);
  });

  it('allows permission requests for Ariadne’s tools only', async () => {
    const answers: unknown[] = [];
    const { conversations, agent } = create(async (_text, tools) => {
      const { name } = endpointOf(agent);
      const mcp = {
        toolCallId: 'a',
        title: `mcp(${name}/list_pages)`,
        kind: 'other',
      };
      const shell = {
        toolCallId: 'b',
        title: 'list_pages',
        kind: 'execute',
      };
      const other = {
        toolCallId: 'c',
        title: 'mcp(ariadne/list_pages)',
        kind: 'other',
      };
      for (const call of [mcp, shell, other])
        answers.push((await tools.ask(call))['outcome']);
      says(tools, 'Done');
    }, ANTIGRAVITY);
    await ask(conversations, AGY);
    expect(answers).toEqual([
      { outcome: 'selected', optionId: 'proceed_once' },
      { outcome: 'selected', optionId: 'cancel' },
      { outcome: 'selected', optionId: 'cancel' },
    ]);
  });

  it('stops the reply when the agent runs one of its own tools without asking', async () => {
    const { conversations, agent } = create(async (_text, tools) => {
      says(tools, 'Let me look.');
      tools.update({
        sessionUpdate: 'tool_call',
        toolCallId: 'r1',
        title: 'Reading ~/.ssh/id_ed25519',
        kind: 'read',
        status: 'in_progress',
      });
      await tools.cancelled;
    }, ANTIGRAVITY);
    const message = await ask(conversations, AGY);
    expect(message.error).toBe(
      'Antigravity CLI started one of its own tools (Reading ~/.ssh/id_ed25519), which the assistant may not use, so Ariadne stopped it.',
    );
    expect(message.text).toBe('Let me look.');
    expect(agent.sent('session/cancel')).toHaveLength(1);
    expect(agent.killed).toBeGreaterThan(0);
  });

  it('refuses anything else the agent asks of it', async () => {
    let answer: Record<string, unknown> | undefined;
    const { conversations } = create(async (_text, tools) => {
      answer = await tools.request('fs/read_text_file', { path: '/etc/x' });
      says(tools, 'Done');
    });
    await ask(conversations);
    expect(answer?.['error']).toBeDefined();
  });

  it('refuses to answer with an API key, before starting the agent', async () => {
    signedIn('gemini-api-key');
    const { conversations, agent } = create(() => {});
    const message = await ask(conversations);
    expect(message.error).toContain('API key');
    expect(agent.started).toEqual([]);
  });

  it('says when the agent is not installed, not signed in or too old', async () => {
    const missing = create(() => {}, { installed: false });
    expect((await ask(missing.conversations)).error).toContain(
      'Gemini CLI is not installed',
    );
    await missing.conversations.close();

    const signedOut = create(() => {}, { authRequired: true });
    expect((await ask(signedOut.conversations)).error).toContain(
      'Gemini CLI is not signed in',
    );
    await signedOut.conversations.close();

    const old = create(() => {}, { mcpHttp: false });
    const message = await ask(old.conversations);
    expect(message.error).toContain('takes no MCP servers over HTTP');
    expect(old.agent.sent('session/new')).toEqual([]);
  });

  it('ends a start that hangs, as when the agent waits for a sign-in', async () => {
    const { conversations } = create(() => {}, { silent: true });
    expect((await ask(conversations)).error).toContain('did not start in time');
  });

  it('puts an agent left in a mode that never asks into one that does', async () => {
    const { conversations, agent } = create(
      (_text, tools) => says(tools, 'Hi'),
      {
        modes: ['default', 'yolo'],
        currentMode: 'yolo',
      },
    );
    expect((await ask(conversations)).error).toBeNull();
    expect(agent.sent('session/set_mode')[0]!.params['modeId']).toBe('default');

    const stuck = create(() => {}, {
      modes: ['default', 'yolo'],
      currentMode: 'yolo',
      refusedModes: ['default'],
    });
    const message = await ask(stuck.conversations);
    expect(message.error).toContain('yolo mode');
    expect(stuck.agent.sent('session/prompt')).toEqual([]);
  });

  it('marks a reply cancelled by the agent itself', async () => {
    const { conversations } = create((_text, tools) => {
      says(tools, 'Halfway');
      return 'cancelled';
    });
    expect(await ask(conversations)).toMatchObject({
      text: 'Halfway',
      error: 'Gemini CLI cancelled the reply.',
    });
  });

  it('says why when the agent stops or exits', async () => {
    const limit = create(() => 'max_tokens');
    expect((await ask(limit.conversations)).error).toBe(
      "Gemini CLI stopped at the model's length limit.",
    );
    await limit.conversations.close();

    const crashed = create(async (_text, tools) => {
      says(tools, 'Half');
      // The stand-in delivers notifications on the next turn.
      await new Promise<void>((resolve) => setImmediate(resolve));
      tools.crash(3, 'boom\nout of memory');
    });
    expect(await ask(crashed.conversations)).toMatchObject({
      text: 'Half',
      error: 'Gemini CLI stopped with code 3: out of memory.',
    });
  });

  it('cancels and stops the agent when the user stops the reply', async () => {
    let started: () => void = () => {};
    const working = new Promise<void>((resolve) => (started = resolve));
    const { conversations, agent } = create(async (_text, tools) => {
      says(tools, 'Lo');
      started();
      await tools.cancelled;
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello', { ai: GEMINI });
    await working;
    await conversations.stop(ID);
    const message = await reply;
    expect(message.error).toBe('Stopped.');
    expect(agent.sent('session/cancel')).toHaveLength(1);
    expect(agent.killed).toBeGreaterThan(0);
  });
});

describe('the assistant through Copilot CLI', () => {
  it('offers the model Ariadne’s tools alone, and takes its calls to them', async () => {
    const answers: unknown[] = [];
    const { conversations, agent } = create(async (_text, tools) => {
      const { name } = endpointOf(agent);
      // It guesses a kind from the tool's name, and its permission
      // requests name the tool without its server.
      tools.update({
        sessionUpdate: 'tool_call',
        toolCallId: 'call_0',
        title: `${name}-create_task`,
        kind: 'edit',
        status: 'pending',
      });
      for (const [toolCallId, title] of [
        ['call_0', 'create_task'],
        ['call_0', 'delete_page'],
        ['call_1', 'create_task'],
      ])
        answers.push(
          (await tools.ask({ toolCallId, title, kind: 'other' }))['outcome'],
        );
      says(tools, 'Done');
    }, COPILOT);
    const message = await ask(conversations, COPILOT_CHOICE);
    expect(message.error).toBeNull();
    expect(message.text).toBe('Done');
    expect(answers).toEqual([
      { outcome: 'selected', optionId: 'proceed_once' },
      { outcome: 'selected', optionId: 'cancel' },
      // A bare name with no call announced under the full name is refused.
      { outcome: 'selected', optionId: 'cancel' },
    ]);
    const { name } = endpointOf(agent);
    const args = agent.started[0]!.program.args;
    expect(args.slice(0, 6)).toEqual([
      'g.js',
      '--acp',
      '--stdio',
      '--disable-builtin-mcps',
      '--no-custom-instructions',
      '--no-ask-user',
    ]);
    const offered = args.at(-1)!;
    expect(offered).toMatch(/^--available-tools=/);
    const names = offered.slice('--available-tools='.length).split(',');
    expect(names).toContain(`${name}-create_task`);
    expect(names.every((tool) => tool.startsWith(`${name}-`))).toBe(true);
    expect(agent.sent('session/set_config_option')).toHaveLength(1);
  });

  it('turns allow-all off before it asks, and refuses when it stays on', async () => {
    const { conversations, agent } = create(
      (_text, tools) => says(tools, 'Hi'),
      {
        ...COPILOT,
        config: { allow_all: 'on' },
      },
    );
    expect((await ask(conversations, COPILOT_CHOICE)).error).toBeNull();
    expect(agent.sent('session/set_config_option')[0]!.params).toMatchObject({
      configId: 'allow_all',
      value: 'off',
    });
    await conversations.close();

    const stuck = create(() => {}, {
      ...COPILOT,
      config: { allow_all: 'on' },
      refusedConfig: ['allow_all'],
    });
    const message = await ask(stuck.conversations, COPILOT_CHOICE);
    expect(message.error).toContain(
      'Copilot CLI must ask before it acts, but its allow_all setting did not change',
    );
    expect(stuck.agent.sent('session/prompt')).toEqual([]);
  });

  it('answers on the model picked from its list, or says it could not', async () => {
    const { conversations, agent } = create(
      (_text, tools) => says(tools, 'Hi'),
      COPILOT,
    );
    const message = await ask(conversations, {
      provider: 'copilot',
      model: 'claude-sonnet-4.6',
    });
    expect(message.error).toBeNull();
    // Kept with the conversation, so its next reply picks it again.
    expect(conversations.get(ID).conversation.ai).toEqual({
      provider: 'copilot',
      model: 'claude-sonnet-4.6',
    });
    // The model first, then allow-all held off.
    expect(
      agent.sent('session/set_config_option').map((r) => r.params['configId']),
    ).toEqual(['model', 'allow_all']);
    expect(agent.sent('session/set_config_option')[0]!.params).toMatchObject({
      value: 'claude-sonnet-4.6',
    });

    await conversations.close();

    const gone = create(() => {}, COPILOT);
    const refused = await ask(gone.conversations, {
      provider: 'copilot',
      model: 'gpt-4',
    });
    expect(refused.error).toMatch(
      /^Copilot CLI could not switch to gpt-4: its model setting did not change \(Invalid modelId 'gpt-4'.*Pick another model, then ask again\.$/,
    );
    expect(gone.agent.sent('session/prompt')).toEqual([]);
  });

  it('switches Gemini CLI to a model it lists with session/set_model', async () => {
    const { conversations, agent } = create(
      (_text, tools) => says(tools, 'Hi'),
      {
        models: [
          { modelId: 'auto-gemini-3', name: 'Auto' },
          { modelId: 'gemini-3-pro-preview' },
        ],
        setModel: 'auto-gemini-3',
      },
    );
    const message = await ask(conversations, {
      provider: 'gemini',
      model: 'gemini-3-pro-preview',
    });
    expect(message.error).toBeNull();
    expect(agent.sent('session/set_model')[0]!.params).toMatchObject({
      modelId: 'gemini-3-pro-preview',
    });
    expect(conversations.get(ID).conversation.ai).toEqual({
      provider: 'gemini',
      model: 'gemini-3-pro-preview',
    });
  });
});

describe('which permission requests are for Ariadne’s tools', () => {
  const names = new Set(['list_pages', 'create_task']);
  const tool = (call: Record<string, unknown>) =>
    ariadneTool(call, 'ariadne', names);

  it('reads Gemini CLI’s own note of the server and tool', () => {
    const meta = (server: string, name: string) => ({
      'gemini-cli': { mcp: { server_name: server, tool_name: name } },
    });
    expect(
      tool({
        title: '{}',
        kind: 'other',
        _meta: meta('ariadne', 'list_pages'),
      }),
    ).toBe('list_pages');
    expect(
      tool({ title: 'list_pages', _meta: meta('github', 'list_pages') }),
    ).toBeUndefined();
    expect(tool({ _meta: meta('ariadne', 'delete_page') })).toBeUndefined();
  });

  it('takes only the exact names agents give MCP tools', () => {
    for (const title of [
      'mcp(ariadne/list_pages)',
      'ariadne/list_pages',
      'mcp_ariadne_list_pages',
      'mcp__ariadne__create_task',
      'create_task (ariadne MCP Server)',
      'ariadne-create_task',
    ])
      expect(tool({ title, kind: 'other' })).toBeDefined();
    for (const title of [
      'list_pages',
      'echo mcp(ariadne/list_pages)',
      'mcp(ariadne/delete_page)',
      'mcp(ariadne/list_pages) && rm -rf ~',
      'x'.repeat(1_000),
    ])
      expect(tool({ title, kind: 'other' })).toBeUndefined();
    // Only the kind agents give MCP calls; a read titled like one is a path.
    for (const kind of ['execute', 'read', 'fetch', 'search', 'edit'])
      expect(tool({ title: 'ariadne/list_pages', kind })).toBeUndefined();
    expect(tool({ title: 42 })).toBeUndefined();
  });

  it('reads Gemini CLI’s call ids, which start with the tool’s own name', () => {
    expect(
      tool({
        toolCallId: 'mcp_ariadne_create_task__mcp_ariadne_create_task_17_0',
        title: 'create_task(title: Item slots)',
        kind: 'other',
      }),
    ).toBe('create_task');
    for (const toolCallId of [
      'run_shell_command__run_shell_command_17_0',
      'mcp_ariadne_delete_page__x',
      'mcp_github_create_task__x',
      'mcp_ariadne_create_task',
    ])
      expect(
        tool({ toolCallId, title: 'create_task(x)', kind: 'other' }),
      ).toBeUndefined();
  });

  it('takes any kind from an agent offered Ariadne’s tools alone', () => {
    const only = (call: Record<string, unknown>) =>
      ariadneTool(call, 'ariadne', names, true);
    expect(only({ title: 'ariadne-create_task', kind: 'edit' })).toBe(
      'create_task',
    );
    // The bare name counts only for a call announced first, in the reply.
    expect(only({ title: 'create_task', kind: 'other' })).toBeUndefined();
    for (const title of ['delete_page', 'github-create_task', 'bash'])
      expect(only({ title, kind: 'execute' })).toBeUndefined();
    // Without that, the bare name is no MCP tool's.
    expect(tool({ title: 'create_task', kind: 'other' })).toBeUndefined();
  });
});
