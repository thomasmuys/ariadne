import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { typicalMsAsync } from '../../../test-fixtures/timing.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { workspaceServer } from './mcp.ts';
import { MAX_TREE_LINES } from './mcp-page-tree.ts';
import { PageStore } from './pages.ts';
import { TaskStore } from './tasks/store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  const server = workspaceServer({ pages, tasks: new TaskStore(database.db) });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
});

async function listPages(args: Record<string, unknown> = {}) {
  const result = (await client.callTool({
    name: 'list_pages',
    arguments: args,
  })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('list_pages', () => {
  it('lists the tree in order, inside a page or to a depth', async () => {
    const plans = pages.create(null, 'Plans');
    const trip = pages.create(plans.id, 'Trip');
    pages.create(trip.id, 'Packing');
    pages.create(null, 'Ideas');

    const tree = (await listPages()).text.split('\n');
    expect(tree[0]).toBe(`- Plans (id: ${plans.id})`);
    expect(tree[1]).toBe(`  - Trip (id: ${trip.id})`);
    expect(tree[2]).toMatch(/^ {4}- Packing \(id: /);
    expect(tree[3]).toMatch(/^- Ideas \(id: /);

    expect((await listPages({ parent_id: plans.id })).text).toMatch(
      /^Pages inside “Plans”:\n- Trip \(id: .+\)\n {2}- Packing/,
    );
    expect((await listPages({ depth: 1 })).text).toContain(
      `- Plans (id: ${plans.id}, 2 more inside)`,
    );
    expect((await listPages({ parent_id: trip.id, depth: 1 })).text).toMatch(
      /^Pages inside “Trip”:\n- Packing \(id: [^,]+\)$/,
    );
  });

  it('says when a page has nothing inside or does not exist', async () => {
    const empty = pages.create(null, 'Empty');
    expect((await listPages({ parent_id: empty.id })).text).toBe(
      '“Empty” has no pages inside it.',
    );
    const gone = await listPages({ parent_id: crypto.randomUUID() });
    expect(gone.isError).toBe(true);
  });

  it('lists at most a few hundred pages and says how many are left', async () => {
    for (let i = 0; i < MAX_TREE_LINES + 20; i += 1)
      pages.create(null, `Page ${i}`);
    const { text } = await listPages();
    const lines = text.split('\n');
    expect(lines).toHaveLength(MAX_TREE_LINES + 1);
    expect(lines.at(-1)).toBe(
      '…and 20 more pages. List the pages inside one with parent_id, or find one with search_pages.',
    );
  });

  it('stays quick in a workspace of 10,000 pages', async () => {
    const roots = Array.from(
      { length: 1_000 },
      (_, i) => pages.create(null, `Area ${i}`).id,
    );
    for (let i = 0; i < 9_000; i += 1)
      pages.create(roots[i % roots.length]!, `Note ${i}`);
    // It walked every page once per parent: about a second at this size.
    expect(await typicalMsAsync(() => listPages())).toBeLessThan(250);
  }, 60_000);
});
