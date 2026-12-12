import type { Options } from '@anthropic-ai/claude-agent-sdk';
import type { NeedsYouItem, Project } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openReplyTools } from '../conversations/reply-tools.ts';
import { assistant, fakeClaude, type Turn } from '../runs/runs-test-setup.ts';
import { startHost, type RunningHost } from '../server.ts';
import { connectClient, result } from '../test-client.ts';
import { createHostToken } from '../token.ts';

const question = 'What is waiting on me?';
type CanUseTool = NonNullable<Options['canUseTool']>;

/** Ask permission in a run. In chat, answer with the reply's own workspace tools. */
const turn: Turn = async function* (prompt, options) {
  if (prompt.includes(question)) {
    const server = (options.mcpServers!['ariadne'] as { instance: McpServer })
      .instance;
    const tools = await openReplyTools({
      server,
      refOf: () => undefined,
      onStep: () => {},
    });
    try {
      const answer = await tools.call('needs_you', {});
      yield assistant({ type: 'text', text: answer.text });
    } finally {
      await tools.close();
    }
    return;
  }
  await options.canUseTool!('Bash', { command: 'npm test' }, {
    signal: new AbortController().signal,
  } as Parameters<CanUseTool>[2]);
  yield assistant({ type: 'text', text: 'Finished.' });
};

let host: RunningHost;
let app: Awaited<ReturnType<typeof connectClient>>;
let agent: Client;
let folder: string;
let game: Project;

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'ariadne-needs-you-'));
  const token = createHostToken();
  const mcpToken = 'm'.repeat(43);
  host = await startHost({
    token,
    port: 0,
    databasePath: ':memory:',
    runQuery: fakeClaude(turn),
    mcp: { token: mcpToken, port: 0 },
  });
  app = await connectClient(host.url, token);
  agent = new Client({ name: 'test', version: '1' });
  await agent.connect(
    new StreamableHTTPClientTransport(new URL(host.mcpUrl!), {
      requestInit: { headers: { Authorization: `Bearer ${mcpToken}` } },
    }),
  );
  game = result(
    await app.call('projects.create', { name: 'Game', folders: [folder] }),
  );
});

afterEach(async () => {
  await agent.close();
  app.socket.close();
  await host.close();
  rmSync(folder, { recursive: true, force: true });
});

async function list(args: Record<string, unknown> = {}) {
  const answer = await agent.callTool({ name: 'needs_you', arguments: args });
  expect(answer.isError).toBeFalsy();
  return (answer.content as { text: string }[])[0]!.text;
}

async function start(projectId: string, prompt: string) {
  const run = result<{ id: string }>(
    await app.call('runs.start', { projectId, prompt, permissionMode: 'ask' }),
  );
  await vi.waitFor(() => {
    const waiting = app.events.some(
      (event) =>
        event.event === 'runs.changed' &&
        event.data.run.id === run.id &&
        event.data.run.status === 'waiting',
    );
    expect(waiting).toBe(true);
  });
  return run.id;
}

describe('needs_you', () => {
  it('lists live waits across projects and filters before paging', async () => {
    const other = result<Project>(
      await app.call('projects.create', { name: 'Notes', folders: [folder] }),
    );
    const first = await start(game.id, 'Test the game');
    await start(other.id, 'Build the guide');
    const all = await list();
    expect(all).toContain('Waiting on you: 2');
    expect(all).toContain(
      `Game · Test the game (run id: ${first}) · Permission to use Bash`,
    );
    expect(all).toContain('Notes · Build the guide');
    expect(all).not.toContain('npm test');
    expect(await list({ limit: 1 })).toContain('Continue with offset 1');
    expect(await list({ offset: 1 })).not.toContain('Test the game');
    expect(await list({ project: 'notes', limit: 1 })).toContain(
      'Build the guide',
    );
    expect(await list({ project: game.id })).not.toContain('Build the guide');
    expect(
      await agent.callTool({
        name: 'needs_you',
        arguments: { project: 'Unknown' },
      }),
    ).toMatchObject({ isError: true });
  });

  it('refuses actions, leaves the prompt unread and follows the user’s answer', async () => {
    const { tools } = await agent.listTools();
    expect(
      tools.filter((tool) => tool.name.startsWith('needs_you')),
    ).toMatchObject([
      { name: 'needs_you', annotations: { readOnlyHint: true } },
    ]);
    await start(game.id, 'Run tests');
    const pending = async () =>
      result<{ items: NeedsYouItem[] }>(await app.call('needsYou.list')).items;
    const [item] = await pending();
    expect(await list({ project: folder })).toContain('Run tests');
    for (const args of [
      { answer: 'yes' },
      { allow: true },
      { approve: true },
      { action: 'deny' },
      { limit: 51 },
    ]) {
      expect(
        await agent.callTool({ name: 'needs_you', arguments: args }),
      ).toMatchObject({ isError: true });
    }
    expect(await pending()).toEqual([
      expect.objectContaining({ key: item!.key, read: false }),
    ]);
    await app.call('needsYou.answer', {
      key: item!.key,
      answer: { kind: 'permission', allow: false },
    });
    expect(await list()).toBe('Nothing is waiting on you.');
  });

  it('lets the assistant answer “What is waiting on me?” from the same queue', async () => {
    await start(game.id, 'Check the build');
    const id = randomUUID();
    await app.call('conversations.send', { id, text: question });
    await vi.waitFor(() => {
      const answer = app.events.find(
        (event) =>
          event.event === 'conversation.message' &&
          event.data.message.role === 'assistant',
      );
      expect(answer).toMatchObject({
        data: {
          message: {
            text: expect.stringContaining('Game · Check the build'),
            changes: [],
          },
        },
      });
    });
  });
});
