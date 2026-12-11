import type { BrowserRequest } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentKeys } from './agent-keys.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { startMcp, type RunningMcp } from './mcp.ts';
import { PageStore } from './pages.ts';
import { TaskStore } from './tasks/store.ts';

const TOKEN = 'a'.repeat(43);
let database: OpenedDatabase;
let keys: AgentKeys;
let mcp: RunningMcp;
let requests: BrowserRequest[];
let tasks: TaskStore;
const clients: Client[] = [];
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const WORK = {
  actor: { kind: 'agent', name: 'Claude Code', runId: RUN_ID },
  browserProfile: 'p-work',
} as const;

beforeEach(async () => {
  database = openDatabase(':memory:');
  keys = new AgentKeys();
  requests = [];
  tasks = new TaskStore(database.db);
  mcp = await startMcp({
    pages: new PageStore(database.db),
    tasks,
    token: TOKEN,
    port: 0,
    keys,
    // A browser that opens every page in a tab with id 1.1.
    browser: {
      request: (request) => {
        requests.push(request);
        return Promise.resolve({
          kind: 'tab',
          tab: {
            id: '1.1',
            url: 'https://example.com/',
            title: 'Example',
            loading: false,
            active: false,
            byAgent: true,
          },
        });
      },
    },
  });
  keys.serving(mcp.url);
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  await mcp.close();
  database.close();
});

/** Calls `tool` as an agent calling with `token`. */
async function callAs(
  token: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<void> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  await client.callTool({ name: tool, arguments: args });
}

/** Opens a page as an agent calling with `token`. */
const openAs = (token: string) =>
  callAs(token, 'open_tab', { url: 'https://example.com/' });

describe('runs’ own keys to the MCP server', () => {
  it('opens a run’s tabs in its identity’s profile, and the user’s agents’ as before', async () => {
    const run = keys.issue(WORK)!;
    expect(run.url).toBe(mcp.url);
    await openAs(run.token);
    await openAs(TOKEN);
    expect(requests).toEqual([
      { kind: 'open', url: 'https://example.com/', profile: 'p-work' },
      { kind: 'open', url: 'https://example.com/' },
    ]);
  });

  it('names the run in the activity of the tasks its agent changes', async () => {
    const task = tasks.create('Ship it');
    const run = keys.issue({ actor: WORK.actor })!;
    await callAs(run.token, 'update_task', { task: task.key, status: 'doing' });
    await callAs(TOKEN, 'update_task', { task: task.key, priority: 'high' });
    const [byOwnAgent, byRun] = tasks.activity.list(task.id).entries;
    expect(byRun?.actor).toEqual({
      kind: 'agent',
      name: 'Claude Code',
      runId: RUN_ID,
    });
    expect(byOwnAgent?.actor).toEqual({
      kind: 'agent',
      name: null,
      runId: null,
    });
  });

  it('refuses a key once its run let go of it', async () => {
    const run = keys.issue(WORK)!;
    run.revoke();
    expect(keys.find(run.token)).toBeUndefined();
    await expect(openAs(run.token)).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('gives no key while the server is not running', () => {
    keys.serving(undefined);
    expect(keys.issue(WORK)).toBeUndefined();
  });
});
