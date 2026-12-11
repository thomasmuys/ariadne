import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { agentRuns } from '../db/schema.ts';
import { usageEntries } from '../db/usage-schema.ts';
import { IdentityStore } from '../identities/store.ts';
import {
  ANTIGRAVITY,
  COPILOT,
  fakeAcp,
  says,
  type FakeAcpOptions,
} from './acp-stand-in.ts';
import { fakeCodex } from './codex-stand-in.ts';
import {
  assistant,
  create,
  database,
  dir,
  fakeClaude,
  projectId,
  settled,
  usage,
  useRunsFixture,
} from './runs-test-setup.ts';

useRunsFixture();

const noClaude = fakeClaude(() => []);

let home: string;

beforeEach(() => {
  home = join(dir, 'home');
  mkdirSync(join(home, '.gemini'), { recursive: true });
  // Gemini CLI signed in with Google, as its own settings say.
  writeFileSync(
    join(home, '.gemini', 'settings.json'),
    '{ "security": { "auth": { "selectedType": "oauth-personal" } } }',
  );
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), '{"x":1}');
});

/** The rows kept, oldest first, with the fields these tests read. */
function rows() {
  return database.db
    .select()
    .from(usageEntries)
    .orderBy(asc(usageEntries.id))
    .all()
    .map((row) => ({
      tool: row.tool,
      model: row.model,
      connection: row.connection,
      identityId: row.identityId,
      projectId: row.projectId,
      runId: row.runId,
      sessionId: row.sessionId,
      tokens: [row.input, row.cacheRead, row.cacheWrite, row.output],
      reported: row.reported,
      costUsd: row.costUsd,
    }));
}

const defaultIdentity = () =>
  new IdentityStore({
    db: database.db,
    connections: { find: () => undefined },
  }).setup().defaultId;

describe('usage of agent runs', () => {
  it("keeps each Claude Code turn's tokens once, by model, account and project", async () => {
    const claude = fakeClaude(function* () {
      yield assistant({ type: 'text', text: 'Done.' });
    });
    const runs = create(claude);
    const changes: unknown[] = [];
    usage.onChange((subject, totals) => changes.push({ subject, totals }));
    const { id } = await runs.start({
      projectId,
      prompt: 'First',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    // A reply starts a new Claude Code that resumes the session, counting
    // on from what the session spent: only the second turn is new.
    await runs.reply(id, 'Second');
    await settled(runs, id);

    const run = {
      tool: 'claude',
      model: 'claude-opus-5-5',
      connection: 'claude',
      identityId: defaultIdentity(),
      projectId,
      runId: id,
      sessionId: 'session-1',
      tokens: [100, 1000, 50, 20],
      reported: true,
      costUsd: 0.25,
    };
    expect(rows()).toEqual([run, run]);
    expect(usage.totals({ kind: 'run', id })).toEqual({
      tokens: {
        input: 200,
        cacheRead: 2000,
        cacheWrite: 100,
        output: 40,
        reasoning: 0,
      },
      costUsd: 0.5,
      // At the table's prices for Opus 5.5, not Claude Code's own.
      cost: {
        usd: expect.closeTo(
          200 * 4e-6 + 2000 * 0.2e-6 + 100 * 5e-6 + 40 * 20e-6,
        ) as number,
        cacheSavingsUsd: expect.closeTo(2000 * 3.8e-6) as number,
        pricedTokens: 2340,
        unpricedTokens: 0,
        localTokens: 0,
      },
      turns: 2,
      unreported: 0,
    });
    expect(changes).toHaveLength(2);
  });

  it('counts only what is new when a session reports what it spent so far', async () => {
    const claude = fakeClaude(function* () {
      yield assistant({ type: 'text', text: 'Done.' });
    });
    const runs = create(claude);
    const { id } = await runs.start({
      projectId,
      prompt: 'First',
      permissionMode: 'acceptEdits',
    });
    // Both messages go to one Claude Code, whose second result counts both.
    await runs.reply(id, 'Second');
    await settled(runs, id);
    expect(rows().map((row) => row.tokens)).toEqual([
      [100, 1000, 50, 20],
      [100, 1000, 50, 20],
    ]);
  });

  it("keeps a Codex run's tokens as its thread reports them", async () => {
    const codex = fakeCodex((_text, tools) => {
      // Two model requests in the turn: each update counts the thread so far.
      for (const [input, cached, output] of [
        [500, 200, 40],
        [1200, 900, 90],
      ])
        tools.notify('thread/tokenUsage/updated', {
          tokenUsage: {
            total: {
              totalTokens: input! + output!,
              inputTokens: input,
              cachedInputTokens: cached,
              cacheWriteInputTokens: 0,
              outputTokens: output,
              reasoningOutputTokens: 30,
            },
            last: {},
            modelContextWindow: 200_000,
          },
        });
      tools.notify('item/completed', {
        item: { type: 'agentMessage', id: 'm1', text: 'Done.' },
      });
    });
    const runs = create(noClaude, {
      codex: { path: () => Promise.resolve('/bin/codex'), spawn: codex.spawn },
    });
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      harness: 'codex',
      permissionMode: 'acceptEdits',
    });
    expect((await settled(runs, id)).status).toBe('done');
    expect(
      rows().map(({ tool, model, connection, sessionId, tokens }) => ({
        tool,
        model,
        connection,
        sessionId,
        tokens,
      })),
    ).toEqual([
      {
        tool: 'codex',
        model: 'gpt-6.2-astra',
        connection: 'codex',
        sessionId: 'thread-1',
        tokens: [300, 200, 0, 40],
      },
      {
        tool: 'codex',
        model: 'gpt-6.2-astra',
        connection: 'codex',
        sessionId: 'thread-1',
        tokens: [0, 700, 0, 50],
      },
    ]);
    expect(usage.totals({ kind: 'run', id }).tokens).toEqual({
      input: 300,
      cacheRead: 900,
      cacheWrite: 0,
      output: 90,
      reasoning: 30,
    });
  });

  const acpAgents: [
    'gemini' | 'copilot' | 'antigravity',
    FakeAcpOptions,
    string | undefined,
    string | null,
  ][] = [
    ['gemini', {}, undefined, null],
    ['copilot', COPILOT, 'gpt-5.4', 'gpt-5.4'],
    ['antigravity', ANTIGRAVITY, undefined, null],
  ];

  it.each(acpAgents)(
    'leaves a row for each %s turn, counted when the agent says',
    async (harness, options, model, named) => {
      for (const counts of [false, true]) {
        const agent = fakeAcp((_text, tools) => says(tools, 'Done.'), {
          ...options,
          ...(counts
            ? {
                usage: (prompts: number) => ({
                  totalTokens: 175 * prompts,
                  inputTokens: 100 * prompts,
                  outputTokens: 25 * prompts,
                  cachedReadTokens: 50 * prompts,
                }),
              }
            : {}),
        });
        const runs = create(noClaude, {
          acp: { find: agent.find, spawn: agent.spawn, home },
        });
        const { id } = await runs.start({
          projectId,
          prompt: 'Fix it',
          harness,
          permissionMode: 'ask',
          ...(model ? { model } : {}),
        });
        expect((await settled(runs, id)).status).toBe('done');
        const [row] = rows().filter((entry) => entry.runId === id);
        expect(row).toMatchObject({
          tool: harness,
          model: named,
          connection: harness,
          projectId,
          tokens: counts ? [100, 50, 0, 25] : [0, 0, 0, 0],
          reported: counts,
        });
        expect(usage.totals({ kind: 'run', id }).unreported).toBe(
          counts ? 0 : 1,
        );
        await runs.close();
      }
    },
  );

  it("grows a Claude Code run's totals while a long turn works, to the same total", async () => {
    // One reply sent in two messages, then a second reply, as Claude Code
    // sends them; each carries the usage known by then.
    const replyOf = (id: string, output: number) =>
      ({
        type: 'assistant',
        message: {
          id,
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'Working.' }],
          usage: {
            input_tokens: 50,
            cache_read_input_tokens: 500,
            cache_creation_input_tokens: 25,
            output_tokens: output,
          },
        },
        parent_tool_use_id: null,
        session_id: 'session-1',
      }) as unknown as SDKMessage;
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    const runs = create(
      fakeClaude(async function* () {
        yield replyOf('msg_1', 2);
        yield replyOf('msg_1', 10);
        yield replyOf('msg_2', 10);
        await released;
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      permissionMode: 'acceptEdits',
    });
    const run = { kind: 'run', id } as const;
    await expect.poll(() => usage.totals(run).tokens.output).toBe(20);
    expect(usage.totals(run)).toMatchObject({
      tokens: { input: 100, cacheRead: 1000, cacheWrite: 50, output: 20 },
      turns: 1,
    });
    // Nothing kept yet: the turn's result counts it.
    expect(rows()).toEqual([]);
    release();
    await settled(runs, id);
    expect(rows().map((row) => row.tokens)).toEqual([[100, 1000, 50, 20]]);
    expect(usage.totals(run)).toMatchObject({
      tokens: { input: 100, cacheRead: 1000, cacheWrite: 50, output: 20 },
      turns: 1,
    });
  });

  it('keeps what a stopped Claude Code turn spent before its result', async () => {
    const runs = create(
      fakeClaude(async function* (_text, options) {
        yield {
          type: 'assistant',
          message: {
            id: 'msg_1',
            model: 'claude-opus-5-5',
            content: [{ type: 'text', text: 'Working.' }],
            usage: { input_tokens: 70, output_tokens: 7 },
          },
          parent_tool_use_id: null,
          session_id: 'session-1',
        } as unknown as SDKMessage;
        const signal = options.abortController!.signal;
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        );
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'Fix it',
      permissionMode: 'acceptEdits',
    });
    await expect.poll(() => usage.totals({ kind: 'run', id }).turns).toBe(1);
    await runs.stop(id);
    await expect
      .poll(() => rows())
      .toMatchObject([{ runId: id, tokens: [70, 0, 0, 7], reported: true }]);
  });

  it.each([
    ['stopped', 'stop'],
    ['failed', 'crash'],
  ] as const)(
    'leaves a row for a %s Gemini turn, with the cost it last told',
    async (_how, end) => {
      let told = () => {};
      const toldCost = new Promise<void>((resolve) => (told = resolve));
      const agent = fakeAcp(async (_text, tools) => {
        tools.update({
          sessionUpdate: 'usage_update',
          used: 1000,
          size: 100_000,
          cost: { amount: 0.04, currency: 'USD' },
        });
        says(tools, 'Looking.');
        told();
        // Later in the turn: what it told before has arrived.
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (end === 'crash') tools.crash(1, 'out of memory');
        else await tools.cancelled;
      });
      const runs = create(noClaude, {
        acp: { find: agent.find, spawn: agent.spawn, home },
      });
      const { id } = await runs.start({
        projectId,
        prompt: 'Fix it',
        harness: 'gemini',
        permissionMode: 'ask',
      });
      if (end === 'stop') {
        await toldCost;
        await new Promise((resolve) => setTimeout(resolve, 50));
        await runs.stop(id);
      }
      await settled(runs, id);
      await expect
        .poll(() => rows())
        .toMatchObject([
          {
            tool: 'gemini',
            runId: id,
            tokens: [0, 0, 0, 0],
            reported: false,
            costUsd: 0.04,
          },
        ]);
      expect(usage.totals({ kind: 'run', id }).unreported).toBe(1);
    },
  );

  it('keeps the usage of a run that is gone, without its link', async () => {
    const runs = create(
      fakeClaude(function* () {
        yield assistant({ type: 'text', text: 'Done.' });
      }),
    );
    const { id } = await runs.start({
      projectId,
      prompt: 'First',
      permissionMode: 'acceptEdits',
    });
    await settled(runs, id);
    await runs.close();
    database.db.delete(agentRuns).where(eq(agentRuns.id, id)).run();
    expect(rows()).toMatchObject([
      { runId: null, projectId, tokens: [100, 1000, 50, 20] },
    ]);
  });
});
