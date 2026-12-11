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
});
