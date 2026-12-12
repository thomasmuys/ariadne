import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { AssistantPromptStore } from './assistant-prompts.ts';
import { ConversationSearch } from './search.ts';
import { ConversationStore } from './store.ts';

let database: OpenedDatabase;
let store: ConversationStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  store = new ConversationStore(
    database.db,
    () => new Date('2026-12-10T09:00:00.000Z'),
  );
  const server = workspaceServer({
    pages: new PageStore(database.db),
    tasks: new TaskStore(database.db),
    assistantPrompts: new AssistantPromptStore(database.db),
    conversationSearch: new ConversationSearch(database.db),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
});

const ID = '00000000-0000-4000-8000-00000000000c';

async function find(args: Record<string, unknown>): Promise<string> {
  const result = (await client.callTool({
    name: 'find_conversations',
    arguments: args,
  })) as { content: { text: string }[] };
  return result.content[0]?.text ?? '';
}

describe('find_conversations', () => {
  it('finds conversations by words, with the line that matched', async () => {
    store.create(ID, 'Rope [knots]');
    store.append(ID, {
      role: 'assistant',
      text: 'A bowline\nholds a loop.',
      reads: [],
      changes: [],
      memory: [],
      error: null,
    });
    expect(await find({ query: 'loop' })).toBe(
      `- [Rope \\[knots\\]](ariadne:conversation/${ID}) · active 2026-12-10T09:00:00.000Z\n  A bowline holds a **loop**.`,
    );
    expect(await find({})).toMatch(/^- \[Rope/);
    expect(await find({ query: 'hitch' })).toBe(
      'No conversations match “hitch”.',
    );
    expect(await find({ after: '2026-12-11' })).toBe(
      'No conversations in those days.',
    );
  });
});

it('lists the saved Assistant questions through a read-only tool, including later additions', async () => {
  const prompts = new AssistantPromptStore(database.db);
  const item = {
    name: 'Explain',
    text: 'Explain {cursor}',
    ai: { provider: 'gemini' as const },
  };
  prompts.change({ kind: 'add', ...item });
  const tools = (await client.listTools()).tools.filter((t) =>
    t.name.includes('prompt'),
  );
  expect(tools).toMatchObject([
    { name: 'list_saved_prompts', annotations: { readOnlyHint: true } },
  ]);
  expect(
    await client.callTool({ name: 'list_saved_prompts', arguments: {} }),
  ).toMatchObject({
    content: [{ type: 'text', text: JSON.stringify([item]) }],
  });
});
