import { NO_TOKENS, type UsageTool } from '@ariadne/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionNameStore } from '../ai/connections.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { openWorkspace, type Workspace } from '../workspace.ts';
import { usageFeature } from './rpc.ts';
import { summaryWords } from './usage-words.ts';

let database: OpenedDatabase;
let workspace: Workspace;
let feature: ReturnType<typeof usageFeature>;
let client: Client;

beforeEach(async () => {
  vi.stubEnv('TZ', 'UTC');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
  database = openDatabase(':memory:');
  workspace = openWorkspace(database.db, {});
  feature = usageFeature(
    { db: database.db, workspace, clients: { broadcast: () => {} } },
    {
      logRoots: () => [],
      codex: {
        path: () => Promise.resolve(undefined),
        spawn: () => {
          throw new Error('Codex is not installed here');
        },
        env: {},
      },
      web: { get: () => Promise.reject(new Error('offline')) },
    },
  );
  const server = workspaceServer({
    pages: workspace.pages,
    tasks: workspace.tasks,
    projects: workspace.projects,
    usage: feature.agentTools.usage,
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await feature.close?.();
  database.close();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', error: !!result.isError };
}

/** One model turn: `input` tokens at $`usd`, as the tool said it cost. */
function spend(
  at: string,
  {
    tool = 'claude',
    projectId = null,
    session = 's1',
    input,
    usd,
  }: {
    tool?: UsageTool;
    projectId?: string | null;
    session?: string;
    input: number;
    usd: number;
  },
) {
  vi.setSystemTime(new Date(at));
  workspace.usage.record({
    owner: { tool, connection: tool, identityId: null, projectId },
    sessionId: session,
    cumulative: false,
    reports: [
      {
        model: 'house-model-1',
        tokens: { ...NO_TOKENS, input },
        costUsd: usd,
        reported: true,
      },
    ],
  });
}

describe('usage_summary', () => {
  it('answers with the numbers the Usage view gets for the same filters', async () => {
    const game = workspace.projects.create('Game', '🎮', []);
    spend('2026-12-10T09:00:00.000Z', {
      tool: 'codex',
      projectId: game.id,
      input: 12_000,
      usd: 1.5,
    });
    spend('2026-12-10T11:00:00.000Z', {
      tool: 'codex',
      input: 3000,
      usd: 0.25,
    });
    spend('2026-12-11T08:00:00.000Z', {
      session: 's2',
      projectId: game.id,
      input: 40_000,
      usd: 4,
    });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));

    const view = await feature.handlers['usage.summary'](
      { range: '7d', filter: { tool: 'codex' }, by: 'project' },
      // The handler reads no connection.
      undefined as never,
    );
    const answer = await call('usage_summary', {
      tool: 'Codex',
      by: 'project',
    });
    expect(answer).toEqual({
      error: false,
      text: summaryWords(view, { tool: 'Codex' }, 20),
    });
    expect(answer.text).toContain(
      'Total: 15,000 tokens (15,000 input, 0 cache read, 0 cache write, 0 output); $1.75 at API prices; 1 session, 2 model turns.',
    );
    expect(answer.text).toContain(
      '- Game: 12,000 tokens, $1.50 at API prices (1 session, Codex)',
    );

    const inGame = await call('usage_summary', { project: 'game', by: 'day' });
    expect(inGame.text).toContain('AI usage in the last 7 days (in Game).');
    expect(inGame.text).toContain('$5.50 at API prices');
    expect(inGame.text).toContain(
      'By day (this computer’s time):\n- 2026-12-11: 40,000 tokens',
    );
    const outsideProjects = await call('usage_summary', { project: 'none' });
    expect(outsideProjects.text).toContain('(in no project)');
    expect(outsideProjects.text).toContain('Total: 3,000 tokens');
  });

  it('lists the top runs and chats with their ids, up to the limit', async () => {
    const run = '0b4f5c1e-1b5e-4f43-9a52-6a4d1f7a2c10';
    database.db.$client
      .prepare(
        `INSERT INTO agent_runs (id, folder, title, permission_mode, status, created_at, updated_at)
         VALUES (?, '/tmp', 'Fix the menu', 'ask', 'done', ?, ?)`,
      )
      .run(run, '2026-12-10T09:00:00.000Z', '2026-12-10T09:00:00.000Z');
    vi.setSystemTime(new Date('2026-12-10T09:00:00.000Z'));
    workspace.usage.record({
      owner: {
        tool: 'claude',
        connection: 'claude',
        identityId: null,
        projectId: null,
        runId: run,
      },
      sessionId: 'r1',
      cumulative: false,
      reports: [
        {
          model: 'house-model-1',
          tokens: { ...NO_TOKENS, input: 500 },
          costUsd: 0.01,
          reported: true,
        },
      ],
    });
    spend('2026-12-10T10:00:00.000Z', { session: 'other', input: 100, usd: 0 });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));

    const top = await call('usage_summary', { by: 'top', limit: 1 });
    expect(top.text).toContain(
      `Runs and chats that used most:\n- Fix the menu: 500 tokens, $0.01 at API prices (agent run, Claude Code, run id: ${run})\n1 more row: ask with a larger limit.`,
    );
  });

  it('says when nothing was spent', async () => {
    expect(await call('usage_summary', { range: '24h' })).toEqual({
      error: false,
      text: 'AI usage in the last 24 hours.\nNothing was spent.',
    });
  });

  it('refuses a tool, project or account it does not know, saying which exist', async () => {
    spend('2026-12-11T08:00:00.000Z', { input: 10, usd: 0.01 });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
    expect(await call('usage_summary', { tool: 'Cursor' })).toEqual({
      error: true,
      text: 'No tool called “Cursor”. The tools are Claude Code, Codex, Gemini CLI, Antigravity CLI, Copilot CLI, Local model.',
    });
    expect((await call('usage_summary', { project: 'Nope' })).error).toBe(true);
    const account = await call('usage_summary', { account: 'Work' });
    expect(account.error).toBe(true);
    expect(account.text).toMatch(
      /^No account called “Work” spent anything in this range\. Accounts that did: /,
    );
  });

  it('finds an account by its name', async () => {
    spend('2026-12-11T08:00:00.000Z', { input: 10, usd: 0.01 });
    spend('2026-12-11T08:00:00.000Z', { tool: 'codex', input: 20, usd: 0.02 });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
    const view = await feature.handlers['usage.summary'](
      { range: '7d' },
      undefined as never,
    );
    const name = view.choices.accounts.find(
      (each) => each.id === 'codex',
    )!.name;
    const answer = await call('usage_summary', { account: name.toUpperCase() });
    expect(answer.text).toContain(`(on ${name})`);
    expect(answer.text).toContain('Total: 20 tokens');
  });

  it('counts only work in Ariadne or only outside it', async () => {
    spend('2026-12-11T08:00:00.000Z', { input: 10, usd: 0.01 });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
    const ours = await call('usage_summary', { source: 'ariadne' });
    expect(ours.text).toContain('(only work done in Ariadne)');
    expect(ours.text).toContain('Total: 10 tokens');
    expect(await call('usage_summary', { source: 'outside' })).toEqual({
      error: false,
      text: 'AI usage in the last 7 days (only use outside Ariadne).\nNothing was spent.',
    });
  });

  it('asks which account when two share a name, and lets a project called none be picked', async () => {
    spend('2026-12-11T08:00:00.000Z', { input: 10, usd: 0.01 });
    spend('2026-12-11T08:00:00.000Z', { tool: 'codex', input: 20, usd: 0.02 });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
    const names = new ConnectionNameStore(database.db);
    names.rename('claude', 'Work');
    names.rename('codex', 'Work');
    const answer = await call('usage_summary', { account: 'work' });
    expect(answer).toEqual({
      error: true,
      text: '2 accounts are called “work” (id: claude, id: codex); pass the id of the one you mean.',
    });
    expect((await call('usage_summary', { account: 'codex' })).text).toContain(
      'Total: 20 tokens',
    );
    const named = workspace.projects.create('None', '', []);
    spend('2026-12-11T09:00:00.000Z', {
      projectId: named.id,
      session: 's9',
      input: 7,
      usd: 0.01,
    });
    vi.setSystemTime(new Date('2026-12-11T10:20:00.000Z'));
    const inNone = await call('usage_summary', { project: 'none' });
    expect(inNone.text).toContain('(in None)');
    expect(inNone.text).toContain('Total: 7 tokens');
  });

  it('caps its input', async () => {
    expect((await call('usage_summary', { limit: 1000 })).error).toBe(true);
    expect((await call('usage_summary', { range: '1y' })).error).toBe(true);
    expect(
      (await call('usage_summary', { project: 'x'.repeat(5000) })).error,
    ).toBe(true);
  });
});

describe('usage_limits', () => {
  it('reads each account’s windows and the limits reached', async () => {
    workspace.usage.limits.report({ tool: 'claude', account: 'claude' }, [
      {
        window: 'five_hour',
        minutes: 300,
        label: null,
        usedPercent: 92,
        resetsAt: '2026-12-11T12:00:00.000Z',
        status: 'warning',
        plan: 'Max plan',
      },
    ]);
    const { text, error } = await call('usage_limits');
    expect(error).toBe(false);
    expect(text).toMatch(
      /^Claude Code · .+ \(Max plan\):\n- Five hours: 92% used, close to its limit, resets 2026-12-11 12:00 UTC \(as of 2026-12-11 10:20 UTC\)/,
    );
    expect(text).toContain('No limit was reached in the last 7 days.');
  });

  it('says when no account has reported anything', async () => {
    expect((await call('usage_limits', { range: '24h' })).text).toBe(
      'No account reported limits or spent tokens in the last week.\n\nNo limit was reached in the last 24 hours.',
    );
  });
});
