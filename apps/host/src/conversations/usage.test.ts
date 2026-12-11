import type { LanguageModelV4StreamPart } from '@ai-sdk/provider';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  OWN_CONNECTIONS,
  type AssistantChoice,
  type ConversationMessage,
} from '@ariadne/contracts';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiService } from '../ai/ai.ts';
import { ArtifactStore } from '../artifacts/store.ts';
import type { RunQuery } from '../claude-code/claude-code.ts';
import { CommentStore } from '../comments.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { usageEntries } from '../db/usage-schema.ts';
import { workspaceServer } from '../mcp.ts';
import { Memory } from '../memory.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import {
  COPILOT,
  fakeAcp,
  type AcpPrompt,
  says,
  type FakeAcpOptions,
} from '../runs/acp-stand-in.ts';
import { fakeCodex } from '../runs/codex-stand-in.ts';
import { TaskStore } from '../tasks/store.ts';
import { UsageStore } from '../usage/store.ts';
import { Conversations, type ConversationChange } from './conversations.ts';

const ID = '7f0c4a52-3b1e-4a8e-9d55-2f3c9a1b6e01';
const IDENTITY = '0d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6';

let database: OpenedDatabase;
let home: string;
let usage: UsageStore;
let projectId: string;
let service: Conversations | undefined;

beforeEach(() => {
  database = openDatabase(':memory:');
  usage = new UsageStore(database.db);
  home = mkdtempSync(join(tmpdir(), 'ariadne-usage-home-'));
  mkdirSync(join(home, '.gemini'), { recursive: true });
  writeFileSync(
    join(home, '.gemini', 'settings.json'),
    '{ "security": { "auth": { "selectedType": "oauth-personal" } } }',
  );
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), '{"x":1}');
  database.db.$client
    .prepare(
      "insert into identities (id, name, claude, codex, gemini, created_at) values (?, 'Work', 'claude', 'codex', 'gemini', '2026-12-01T00:00:00.000Z')",
    )
    .run(IDENTITY);
});

afterEach(async () => {
  await service?.close();
  service = undefined;
  database.close();
  rmSync(home, { recursive: true, force: true });
});

let sessions = 0;

/**
 * Claude Code's answer, whose `modelUsage` counts 300 input tokens. Each
 * reply is a session of its own, as replies keep none.
 */
const claude: RunQuery = ({ prompt }) =>
  (async function* () {
    const session = `claude-session-${++sessions}`;
    yield {
      type: 'system',
      subtype: 'init',
      apiKeySource: 'none',
      session_id: session,
    } as unknown as SDKMessage;
    // The one question this reply asks.
    await prompt[Symbol.asyncIterator]().next();
    yield {
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        rateLimitType: 'five_hour',
        utilization: 0.25,
      },
      session_id: session,
    } as unknown as SDKMessage;
    yield {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Hello.' }] },
      parent_tool_use_id: null,
    } as unknown as SDKMessage;
    yield {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'Hello.',
      session_id: session,
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 300,
          outputTokens: 40,
          cacheReadInputTokens: 2000,
          cacheCreationInputTokens: 0,
          costUSD: 0.01,
        },
      },
    } as unknown as SDKMessage;
  })();

/** A local model's one answer, with the usage the AI SDK reads. */
function localModel(): MockLanguageModelV4 {
  const chunks: LanguageModelV4StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Hello.' },
    { type: 'text-end', id: 't' },
    {
      type: 'finish',
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 120, noCache: 120, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 15, text: 15, reasoning: 0 },
      },
    },
  ];
  return new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({ stream: simulateReadableStream({ chunks }) }),
  });
}

function create(
  agent: Partial<FakeAcpOptions> = {},
  script: AcpPrompt = (_text, tools) => says(tools, 'Hello.'),
): Conversations {
  const pages = new PageStore(database.db);
  const tasks = new TaskStore(database.db);
  projectId = new ProjectStore(database.db, pages, tasks).create(
    'Game',
    '',
    [],
  ).id;
  const artifacts = new ArtifactStore(database.db);
  const comments = new CommentStore(database.db);
  const codex = fakeCodex((_text, tools) => {
    tools.notify('account/rateLimits/updated', {
      rateLimits: {
        primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: null },
      },
    });
    tools.notify('thread/tokenUsage/updated', {
      tokenUsage: {
        total: {
          inputTokens: 500,
          cachedInputTokens: 100,
          cacheWriteInputTokens: 0,
          outputTokens: 50,
          reasoningOutputTokens: 0,
        },
      },
    });
    tools.notify('item/completed', {
      item: { type: 'agentMessage', id: 'm1', text: 'Hello.' },
    });
  });
  const acp = (options = {}) =>
    fakeAcp(script, {
      usage: () => ({ totalTokens: 90, inputTokens: 80, outputTokens: 10 }),
      ...options,
    });
  const gemini = acp(agent);
  service = new Conversations({
    db: database.db,
    pages,
    tasks,
    artifacts,
    comments,
    memory: new Memory({ db: database.db, pages, tasks }),
    tools: (around) =>
      workspaceServer({ pages, tasks, artifacts, comments, around }),
    ai: new AiService({ db: database.db, model: () => localModel() }),
    query: claude,
    findClaudePath: () => Promise.resolve('/found/claude'),
    codex: {
      path: () => Promise.resolve('/bin/codex'),
      spawn: codex.spawn,
      env: {},
    },
    acp: { find: gemini.find, spawn: gemini.spawn, home },
    identityOf: (asked) =>
      asked === projectId
        ? { id: IDENTITY, connections: OWN_CONNECTIONS }
        : { connections: OWN_CONNECTIONS },
    usage,
  });
  return service;
}

/** Resolves with the stored reply once the conversation stops answering. */
function replied(conversations: Conversations): Promise<ConversationMessage> {
  let message: ConversationMessage | undefined;
  return new Promise((resolve) => {
    const stop = conversations.onChange((change: ConversationChange) => {
      if (change.kind === 'message' && change.message.role === 'assistant')
        message = change.message;
      if (
        message &&
        change.kind === 'conversation' &&
        change.conversation.status === 'idle'
      ) {
        stop();
        resolve(message);
      }
    });
  });
}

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
      conversationId: row.conversationId,
      input: row.input,
      output: row.output,
    }));
}

describe('usage of assistant answers', () => {
  const tools: [
    AssistantChoice,
    string | null,
    number,
    number,
    Partial<FakeAcpOptions>,
  ][] = [
    [{ provider: 'claude' }, 'claude-sonnet-5-5', 300, 40, {}],
    [
      { provider: 'codex', model: 'gpt-6.2-astra' },
      'gpt-6.2-astra',
      400,
      50,
      {},
    ],
    // An agent that names no model leaves the row's model empty.
    [{ provider: 'gemini' }, null, 80, 10, {}],
    [{ provider: 'antigravity' }, null, 80, 10, {}],
    [{ provider: 'copilot', model: 'gpt-5.4' }, 'gpt-5.4', 80, 10, COPILOT],
    [{ provider: 'local', model: 'qwen3:8b' }, 'qwen3:8b', 120, 15, {}],
  ];

  it.each(tools)(
    "keeps the tokens of an answer from %o, as the project's identity",
    async (ai, model, input, output, agent) => {
      const conversations = create(agent);
      const reply = replied(conversations);
      conversations.send(ID, 'Hello?', { ai, projectId });
      expect((await reply).error).toBeNull();
      expect(rows()).toEqual([
        {
          tool: ai.provider,
          model,
          connection: ai.provider,
          identityId: IDENTITY,
          projectId,
          conversationId: ID,
          input,
          output,
        },
      ]);
      expect(usage.totals({ kind: 'conversation', id: ID }).tokens.input).toBe(
        input,
      );
    },
  );

  it.each([
    { provider: 'claude' } as const,
    { provider: 'codex', model: 'gpt-6.2-astra' } as const,
  ])('keeps the usage windows %o reports with an answer', async (ai) => {
    const conversations = create();
    const reply = replied(conversations);
    conversations.send(ID, 'Hello?', { ai, projectId });
    await reply;
    expect(
      usage.limits.limits({ range: '30d', names: (id) => id, outside: true })
        .accounts,
    ).toEqual([
      expect.objectContaining({
        tool: ai.provider,
        account: ai.provider,
        windows: [
          expect.objectContaining({ name: 'Five hours', usedPercent: 25 }),
        ],
      }),
    ]);
  });

  it('counts each answer to a question asked again, and keeps them once the conversation is deleted', async () => {
    const conversations = create();
    let reply = replied(conversations);
    conversations.send(ID, 'Hello?');
    const first = await reply;
    reply = replied(conversations);
    conversations.retry(first.id);
    await reply;
    expect(usage.totals({ kind: 'conversation', id: ID })).toMatchObject({
      tokens: { input: 600, output: 80 },
      turns: 2,
      costUsd: 0.02,
    });
    conversations.delete(ID);
    expect(rows().map((row) => [row.conversationId, row.input])).toEqual([
      [null, 300],
      [null, 300],
    ]);
  });

  it('keeps a turn of an ACP answer that failed, with the cost it last told', async () => {
    const conversations = create({}, async (_text, tools) => {
      tools.update({
        sessionUpdate: 'usage_update',
        used: 1000,
        size: 100_000,
        cost: { amount: 0.03, currency: 'USD' },
      });
      // Answered in order: what it told before has arrived.
      await tools.request('_test/ping', {});
      tools.crash(1, 'out of memory');
    });
    const reply = replied(conversations);
    conversations.send(ID, 'Hello?', { ai: { provider: 'gemini' }, projectId });
    expect((await reply).error).toContain('out of memory');
    expect(usage.totals({ kind: 'conversation', id: ID })).toMatchObject({
      tokens: { input: 0, output: 0 },
      costUsd: 0.03,
      turns: 1,
      unreported: 1,
    });
  });
});
