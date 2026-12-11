import { beforeEach, describe, expect, it } from 'vitest';
import { AgentKeys } from '../agent-keys.ts';
import { IdentityStore } from '../identities/store.ts';
import { fakeAcp, says } from './acp-stand-in.ts';
import { fakeCodex, said } from './codex-stand-in.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  projectId,
  projects,
  settled,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const MCP_URL = 'http://127.0.0.1:47701/mcp';

let keys: AgentKeys;
let workId: string;

beforeEach(() => {
  keys = new AgentKeys();
  keys.serving(MCP_URL);
  const identities = new IdentityStore({
    db: database.db,
    connections: { find: () => undefined },
  });
  workId = identities
    .add('Work')
    .identities.find((identity) => identity.name === 'Work')!.id;
  identities.update(workId, { browserProfile: 'p-work' });
  projects.update(projectId, { identityId: workId });
});

/** The bearer token in an `Authorization` header. */
const bearer = (header: string | undefined) =>
  header?.replace(/^Bearer /, '') ?? '';

describe('runs’ agents browse in their identity’s profile', () => {
  it('gives a Claude Code run Ariadne’s server with a key of its own, good while it works', async () => {
    let caller: unknown;
    const claude = fakeClaude(function* (_text, options) {
      const server = options.mcpServers?.['ariadne'] as {
        headers: Record<string, string>;
      };
      caller = keys.find(bearer(server.headers['Authorization']));
      yield assistant({ type: 'text', text: 'Read it.' });
    });
    const runs = create(claude, { agentKeys: keys });
    const run = await runs.start({
      projectId,
      prompt: 'Read the docs',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, run.id);
    expect(claude.calls[0]?.mcpServers).toEqual({
      ariadne: {
        type: 'http',
        url: MCP_URL,
        headers: { Authorization: expect.stringMatching(/^Bearer .{43}$/) },
      },
    });
    expect(caller).toEqual({
      actor: { kind: 'agent', name: 'Claude Code', runId: run.id },
      browserProfile: 'p-work',
    });
    // The agent exited: its key no longer opens anything.
    const server = claude.calls[0]!.mcpServers!['ariadne'] as {
      headers: Record<string, string>;
    };
    expect(keys.find(bearer(server.headers['Authorization']))).toBeUndefined();
  });

  it('gives a run whose identity names no profile a key that names the run', async () => {
    projects.update(projectId, { identityId: null });
    let caller: unknown;
    const claude = fakeClaude(function* (_text, options) {
      const server = options.mcpServers?.['ariadne'] as {
        headers: Record<string, string>;
      };
      caller = keys.find(bearer(server.headers['Authorization']));
      yield assistant({ type: 'text', text: 'Ok.' });
    });
    const runs = create(claude, { agentKeys: keys });
    const run = await runs.start({
      projectId,
      prompt: 'Read the docs',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, run.id);
    // Its tabs open as Settings says; its changes name it.
    expect(caller).toEqual({
      actor: { kind: 'agent', name: 'Claude Code', runId: run.id },
    });
  });

  it('lays the server over a Codex run’s own config', async () => {
    let caller: unknown;
    const codex = fakeCodex((_text, tools) => {
      const started = codex.sent('thread/start')[0]?.params['config'] as {
        mcp_servers: Record<string, { http_headers: Record<string, string> }>;
      };
      caller = keys.find(
        bearer(started.mcp_servers['ariadne']!.http_headers['Authorization']),
      );
      said(tools, 'msg-1', 'Ok.');
    });
    const runs = create(
      fakeClaude(() => []),
      {
        agentKeys: keys,
        codex: {
          path: () => Promise.resolve('/found/codex'),
          spawn: codex.spawn,
        },
      },
    );
    const run = await runs.start({
      projectId,
      prompt: 'Read the docs',
      harness: 'codex',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, run.id);
    const config = codex.sent('thread/start')[0]?.params['config'] as {
      mcp_servers: Record<
        string,
        { url: string; http_headers: Record<string, string> }
      >;
    };
    const server = config.mcp_servers['ariadne']!;
    expect(server).toMatchObject({ url: MCP_URL, enabled: true });
    expect(
      keys.find(bearer(server.http_headers['Authorization'])),
    ).toBeUndefined();
    // Live while the agent worked, gone once it exited.
    expect(caller).toEqual({
      actor: { kind: 'agent', name: 'Codex', runId: run.id },
      browserProfile: 'p-work',
    });
  });

  it('hands an ACP agent the server in its new session', async () => {
    const agent = fakeAcp((_text, tools) => says(tools, 'Ok.', 'm1'));
    const runs = create(
      fakeClaude(() => []),
      {
        agentKeys: keys,
        acp: { find: agent.find, spawn: agent.spawn, home: dir },
      },
    );
    const run = await runs.start({
      projectId,
      prompt: 'Read the docs',
      harness: 'antigravity',
      permissionMode: 'ask',
    });
    await settled(runs, run.id);
    expect(agent.sent('session/new')[0]?.params['mcpServers']).toEqual([
      {
        type: 'http',
        name: 'ariadne',
        url: MCP_URL,
        headers: [
          {
            name: 'Authorization',
            value: expect.stringMatching(/^Bearer .{43}$/),
          },
        ],
      },
    ]);
  });
});
