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
const clients: Client[] = [];

beforeEach(async () => {
  database = openDatabase(':memory:');
  keys = new AgentKeys();
  requests = [];
  mcp = await startMcp({
    pages: new PageStore(database.db),
    tasks: new TaskStore(database.db),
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

/** Opens a page as an agent calling with `token`. */
async function openAs(token: string): Promise<void> {
  const client = new Client({ name: 'test', version: '1.0.0' });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  await client.callTool({
    name: 'open_tab',
    arguments: { url: 'https://example.com/' },
  });
}

describe('runs’ own keys to the MCP server', () => {
  it('opens a run’s tabs in its identity’s profile, and the user’s agents’ as before', async () => {
    const run = keys.issue({ browserProfile: 'p-work' })!;
    expect(run.url).toBe(mcp.url);
    await openAs(run.token);
    await openAs(TOKEN);
    expect(requests).toEqual([
      { kind: 'open', url: 'https://example.com/', profile: 'p-work' },
      { kind: 'open', url: 'https://example.com/' },
    ]);
  });

  it('refuses a key once its run let go of it', async () => {
    const run = keys.issue({ browserProfile: 'p-work' })!;
    run.revoke();
    expect(keys.find(run.token)).toBeUndefined();
    await expect(openAs(run.token)).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it('gives no key while the server is not running', () => {
    keys.serving(undefined);
    expect(keys.issue({ browserProfile: 'p-work' })).toBeUndefined();
  });
});
