import type { RunInstructions } from './session/session-text.ts';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AskClaudeModels } from '../claude-code/claude-models.ts';
import type { AgentRun, RunEvent } from '@ariadne/contracts';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import type { AgentKeys } from '../agent-keys.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { IdentityStore } from '../identities/store.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import { claudeEnv, type RunQuery } from '../claude-code/claude-code.ts';
import { AgentRuns } from './runs.ts';
import { Runs } from './tracker.ts';
import { UsageStore } from '../usage/store.ts';

/**
 * What the runs tests share: a stand-in for Claude Code, messages it sends,
 * and a fresh database with one project linked to a folder for each test.
 */

/** What the stand-in for Claude Code does with one user message. */
export type Turn = (
  text: string,
  options: Options,
) => AsyncIterable<SDKMessage> | Iterable<SDKMessage>;

/**
 * A stand-in for the Agent SDK's `query`: for each message the run sends, it
 * plays `turn` and ends the turn with a result that answers that message.
 * It stops when the input ends, and throws when the run is aborted.
 */
export function fakeClaude(
  turn: Turn,
  {
    sessionId = 'session-1',
    cost = 0.25,
    isError = false,
  }: {
    sessionId?: string;
    cost?: number;
    isError?: boolean | ((text: string) => boolean);
  } = {},
): RunQuery & { calls: Options[] } {
  const calls: Options[] = [];
  // A resumed session's results count on from what it spent before.
  const spent = new Map<string, number>();
  const query: RunQuery = ({ prompt, options }) => {
    calls.push(options);
    const signal = options.abortController!.signal;
    async function* run(): AsyncGenerator<SDKMessage> {
      yield {
        type: 'system',
        subtype: 'init',
        apiKeySource: 'oauth',
        claude_code_version: '9.9.9',
        model: 'claude-opus-5-5',
        session_id: sessionId,
      } as unknown as SDKMessage;
      let total = 0;
      let turns = options.resume ? (spent.get(sessionId) ?? 0) : 0;
      for await (const message of prompt) {
        const text = message.message.content as string;
        for await (const out of turn(text, options)) {
          if (signal.aborted) throw new Error('aborted');
          yield out;
        }
        if (signal.aborted) throw new Error('aborted');
        total += cost;
        turns += 1;
        spent.set(sessionId, turns);
        yield {
          ...result(message.uuid!, { total, turns, sessionId, cost }),
          is_error: typeof isError === 'function' ? isError(text) : isError,
        } as SDKMessage;
      }
    }
    return run();
  };
  return Object.assign(query, { calls });
}

export function assistant(...content: unknown[]): SDKMessage {
  return {
    type: 'assistant',
    message: { content },
    parent_tool_use_id: null,
    session_id: 'session-1',
  } as unknown as SDKMessage;
}

export function toolResult(id: string, text: string): SDKMessage {
  return {
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content: text }],
    },
    parent_tool_use_id: null,
    session_id: 'session-1',
  } as unknown as SDKMessage;
}

/**
 * A turn's result. Like Claude Code's, its `modelUsage` counts everything
 * the session spent so far: here 100 input, 1,000 cache read, 50 cache
 * written and 20 output tokens a turn.
 */
function result(
  uuid: string,
  {
    total,
    turns,
    sessionId,
    cost,
  }: { total: number; turns: number; sessionId: string; cost: number },
): SDKMessage {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'All done.',
    num_turns: 2,
    total_cost_usd: total,
    modelUsage: {
      'claude-opus-5-5': {
        inputTokens: 100 * turns,
        outputTokens: 20 * turns,
        cacheReadInputTokens: 1000 * turns,
        cacheCreationInputTokens: 50 * turns,
        costUSD: cost * turns,
      },
    },
    user_message_uuids: [uuid],
    session_id: sessionId,
  } as unknown as SDKMessage;
}

/** Resolves when `check` holds after a change, or at once if it does. */
export function until(runs: AgentRuns, check: () => boolean): Promise<void> {
  if (check()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = runs.onChange(() => {
      if (!check()) return;
      stop();
      resolve();
    });
  });
}

export function settled(runs: AgentRuns, id: string): Promise<AgentRun> {
  return until(runs, () => {
    const status = runs.get(id).status;
    return status !== 'running' && status !== 'waiting';
  }).then(() => runs.get(id));
}

export const kinds = (events: RunEvent[]) => events.map((event) => event.kind);

export let dir: string;
export let folder: string;
export let database: OpenedDatabase;
export let tasks: TaskStore;
export let projects: ProjectStore;
export let projectId: string;
export let tracker: Runs;
/** Where the runs' tokens go. */
export let usage: UsageStore;
let service: AgentRuns | undefined;

export function create(
  query: RunQuery,
  extra: {
    claudePath?: string;
    findClaudePath?: () => Promise<string | undefined>;
    askClaudeModels?: AskClaudeModels;
    worktrees?: string;
    codex?: NonNullable<ConstructorParameters<typeof AgentRuns>[0]['codex']>;
    acp?: NonNullable<ConstructorParameters<typeof AgentRuns>[0]['acp']>;
    connections?: NonNullable<
      ConstructorParameters<typeof AgentRuns>[0]['connections']
    >;
    dataFolder?: string;
    agentKeys?: AgentKeys;
    cloud?: NonNullable<ConstructorParameters<typeof AgentRuns>[0]['cloud']>;
    instructions?: ConstructorParameters<typeof AgentRuns>[0]['instructions'];
    memories?: ConstructorParameters<typeof AgentRuns>[0]['memories'];
    sharedFolders?: ConstructorParameters<typeof AgentRuns>[0]['sharedFolders'];
  } = {},
) {
  const connections = extra.connections ?? { find: () => undefined };
  service = new AgentRuns({
    db: database.db,
    projects,
    tasks,
    tracker,
    query,
    findClaudePath: () => Promise.resolve('/found/claude'),
    // Lists none unless a test says, so the pickers offer the fallback.
    askClaudeModels: () => Promise.resolve([]),
    env: claudeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'sk-secret' }),
    // A test's own identities win; the default one finds the same connections.
    identities: new IdentityStore({ db: database.db, connections }),
    // The stand-ins never linger: waits sized for real agents only slow tests.
    shutdownWaitMs: 100,
    usage,
    ...extra,
    cloud: { afterLinkMs: 0, ...extra.cloud },
    connections,
  });
  return service;
}

/** Gives each test a fresh database, folder and project, and cleans up after. */
export function useRunsFixture(): void {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-runs-'));
    folder = join(dir, 'game');
    mkdirSync(folder);
    database = openDatabase(':memory:');
    const pages = new PageStore(database.db);
    tasks = new TaskStore(database.db);
    projects = new ProjectStore(database.db, pages, tasks);
    projectId = projects.create('Game', '', [folder]).id;
    tracker = new Runs({ quietMs: 0 });
    usage = new UsageStore(database.db);
  });

  afterEach(async () => {
    await service?.close();
    service = undefined;
    database.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

/** Instructions as `ProjectInstructionsStore.forRun` gives them, for stand-ins. */
export function givenInstructions(
  text: string,
  { cut = false, digest = 'first' }: { cut?: boolean; digest?: string } = {},
): RunInstructions {
  return {
    text,
    cut,
    told: {
      pageId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
      versionId: 1,
      versionAt: '2026-12-12T07:00:00.000Z',
      chars: text.length,
      cut,
      digest,
    },
  };
}
