import { NO_TOKENS, type UsageTokens } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConversationStore } from '../conversations/store.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { TaskStore } from '../tasks/store.ts';
import type { UsageReport } from './reports.ts';
import { UsageStore, type UsageOwner } from './store.ts';

let dir: string;
let database: OpenedDatabase;
let usage: UsageStore;
let conversations: ConversationStore;
let projects: ProjectStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-usage-'));
  database = openDatabase(join(dir, 'workspace.db'));
  usage = new UsageStore(database.db, () => new Date('2026-12-11T10:00:00Z'));
  conversations = new ConversationStore(database.db, () => new Date());
  const pages = new PageStore(database.db);
  projects = new ProjectStore(database.db, pages, new TaskStore(database.db));
});

afterEach(() => {
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

const tokens = (input: number, output = 0): UsageTokens => ({
  ...NO_TOKENS,
  input,
  output,
});

const report = (
  input: number,
  extra: Partial<UsageReport> = {},
): UsageReport => ({
  model: 'claude-opus-5-5',
  tokens: tokens(input, input / 10),
  costUsd: null,
  reported: true,
  ...extra,
});

function owner(conversationId: string, projectId: string | null = null) {
  return {
    tool: 'claude',
    connection: 'claude',
    identityId: null,
    projectId,
    conversationId,
  } satisfies UsageOwner;
}

const chat = { kind: 'conversation', id: 'c1' } as const;

describe('UsageStore', () => {
  beforeEach(() => conversations.create('c1', 'Plans'));

  it('keeps what a session spent since its last report, and all of a count that started over', () => {
    const record = (input: number) =>
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'model',
        reports: [report(input)],
      });
    record(100);
    record(250);
    // Lower than before: the tool counts from nothing again.
    record(40);
    // Nothing new: no row.
    record(40);
    // Counting on from where it started over.
    record(60);
    expect(usage.totals(chat)).toEqual({
      tokens: { ...tokens(310, 31) },
      costUsd: null,
      // Opus 5.5 at the bundled table's $4 and $20 a million.
      cost: {
        usd: expect.closeTo(310 * 4e-6 + 31 * 20e-6) as number,
        cacheSavingsUsd: 0,
        pricedTokens: 341,
        unpricedTokens: 0,
        localTokens: 0,
      },
      turns: 4,
      unreported: 0,
    });
  });

  it('counts each model of a session apart, and turns that are not cumulative whole', () => {
    usage.record({
      owner: owner('c1'),
      sessionId: 's1',
      cumulative: 'model',
      reports: [report(100), report(10, { model: 'claude-haiku-5-5' })],
    });
    usage.record({
      owner: owner('c1'),
      sessionId: 's1',
      cumulative: 'model',
      reports: [report(100), report(30, { model: 'claude-haiku-5-5' })],
    });
    usage.record({
      owner: owner('c1'),
      sessionId: null,
      cumulative: false,
      reports: [report(5), report(5)],
    });
    expect(usage.totals(chat).tokens.input).toBe(100 + 30 + 10);
    expect(usage.totals(chat).turns).toBe(5);
  });

  it('counts a session-wide count once when the model it names changes, also after a restart', () => {
    const record = (input: number, model: string) =>
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'session',
        reports: [report(input, { model })],
      });
    record(100, 'gpt-5.4');
    record(150, 'gpt-5.5');
    database.close();
    database = openDatabase(join(dir, 'workspace.db'));
    usage = new UsageStore(database.db);
    record(200, 'gpt-5.4');
    expect(usage.totals(chat)).toMatchObject({
      tokens: tokens(200, 20),
      turns: 3,
    });
  });

  it('keeps the cost a tool reported, less what the session reported before', () => {
    for (const costUsd of [0.5, 1.25])
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'model',
        reports: [report(costUsd * 100, { costUsd })],
      });
    expect(usage.totals(chat).costUsd).toBe(1.25);
  });

  it('keeps a turn whose tool said nothing, and says so', () => {
    usage.record({
      owner: owner('c1'),
      sessionId: 's1',
      cumulative: 'model',
      reports: [report(0, { reported: false, tokens: NO_TOKENS })],
    });
    expect(usage.totals(chat)).toMatchObject({ turns: 1, unreported: 1 });
  });

  it('adds an unfinished turn to the session, whether or not its next count includes it', () => {
    const record = (input: number, unfinished = false) =>
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'model',
        ...(unfinished ? { unfinished } : {}),
        reports: [report(input)],
      });
    record(100);
    // Stopped before the tool counted it: kept as it is.
    record(30, true);
    // A count that took it in counts on from there...
    record(150);
    expect(usage.totals(chat).tokens.input).toBe(150);
    // ...and one that started over is kept whole.
    record(10, true);
    record(20);
    expect(usage.totals(chat).tokens.input).toBe(150 + 10 + 20);
    expect(usage.totals(chat).turns).toBe(5);
  });

  it('never counts a session again when an unfinished turn told more than the tool counted', () => {
    const record = (input: number, unfinished = false) =>
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'model',
        ...(unfinished ? { unfinished } : {}),
        reports: [report(input)],
      });
    record(100);
    // The replies told 50, but the tool counts only 20 of them.
    record(50, true);
    record(120);
    // Above its own last count: it went on, and nothing is new.
    expect(usage.totals(chat).tokens.input).toBe(150);
    record(200);
    expect(usage.totals(chat).tokens.input).toBe(230);
  });

  it('keeps a turn that told no tokens after counted ones, with only its new cost', () => {
    const record = (input: number | undefined, costUsd: number) =>
      usage.record({
        owner: owner('c1'),
        sessionId: 's1',
        cumulative: 'session',
        reports: [
          input === undefined
            ? { model: null, tokens: NO_TOKENS, costUsd, reported: false }
            : report(input, { model: null, costUsd }),
        ],
      });
    record(100, 0.5);
    // The turn failed: the agent said only what the session cost so far.
    record(undefined, 0.75);
    record(160, 1);
    expect(usage.totals(chat)).toMatchObject({
      tokens: tokens(160, 16),
      costUsd: 1,
      turns: 3,
      unreported: 1,
    });
  });

  it('tells listeners the new totals of what spent more', () => {
    const heard: unknown[] = [];
    usage.onChange((subject, totals) =>
      heard.push({ subject, input: totals.tokens.input }),
    );
    usage.record({
      owner: owner('c1'),
      sessionId: null,
      cumulative: false,
      reports: [report(70)],
    });
    expect(heard).toEqual([{ subject: chat, input: 70 }]);
  });

  it('keeps usage after the conversation and project are deleted, without their links', () => {
    const projectId = projects.create('Game', '', []).id;
    usage.record({
      owner: owner('c1', projectId),
      sessionId: null,
      cumulative: false,
      reports: [report(70)],
    });
    conversations.delete('c1');
    projects.delete(projectId);
    const rows = database.db.$client
      .prepare('select conversation_id, project_id, input from usage_entries')
      .all();
    expect(rows).toEqual([
      { conversation_id: null, project_id: null, input: 70 },
    ]);
  });

  it('keeps no link to what is already gone when the turn ends', () => {
    usage.record({
      owner: { ...owner('gone', 'no-project'), identityId: 'no-identity' },
      sessionId: null,
      cumulative: false,
      reports: [report(70)],
    });
    const rows = database.db.$client
      .prepare(
        'select conversation_id, project_id, identity_id, input from usage_entries',
      )
      .all();
    expect(rows).toEqual([
      { conversation_id: null, project_id: null, identity_id: null, input: 70 },
    ]);
  });

  it('keeps everything across a restart of the host', () => {
    usage.record({
      owner: owner('c1'),
      sessionId: 's1',
      cumulative: 'model',
      reports: [report(100)],
    });
    database.close();
    database = openDatabase(join(dir, 'workspace.db'));
    usage = new UsageStore(database.db);
    // The session's earlier count is still known after the restart.
    usage.record({
      owner: owner('c1'),
      sessionId: 's1',
      cumulative: 'model',
      reports: [report(160)],
    });
    expect(usage.totals(chat)).toMatchObject({
      tokens: tokens(160, 16),
      turns: 2,
    });
  });

  describe('cost at API prices', () => {
    const record = (
      tool: UsageOwner['tool'],
      model: string | null,
      input: number,
      costUsd: number | null = null,
    ) =>
      usage.record({
        owner: { ...owner('c1'), tool },
        sessionId: null,
        cumulative: false,
        reports: [report(input, { model, tokens: tokens(input), costUsd })],
      });

    it('prices each model at its own rate, never $0 for one without a price', () => {
      record('claude', 'claude-opus-5-5', 1_000_000);
      record('claude', 'claude-sonnet-5-5', 1_000_000);
      record('codex', 'no-such-model', 500);
      record('local', 'llama3', 70);
      // Not in the table, but the tool said what it cost.
      record('claude', 'claude-next-9', 30, 0.25);
      // Said for one turn of two: no cost is guessed for the other.
      record('claude', 'claude-half-1', 200, 1);
      record('claude', 'claude-half-1', 300);
      const { cost } = usage.totals(chat);
      expect(cost.usd).toBeCloseTo(4 + 2 + 0.25);
      expect(cost.pricedTokens).toBe(2_000_030);
      expect(cost.unpricedTokens).toBe(500 + 500);
      expect(cost.localTokens).toBe(70);
    });

    it('costs at the newest prices once a table is downloaded', () => {
      record('claude', 'claude-opus-5-5', 1_000_000);
      usage.prices.keep(
        { 'claude-opus-5-5': { input: 1e-6, output: 1e-6 } },
        '2027-01-01T00:00:00.000Z',
      );
      expect(usage.totals(chat).cost.usd).toBeCloseTo(1);
    });
  });
});
