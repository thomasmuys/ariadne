import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { typicalMsAsync } from '../../../test-fixtures/timing.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { workspaceServer } from './mcp.ts';
import { MAX_TREE_LINES } from './mcp-page-tree.ts';
import { PageStore } from './pages.ts';
import { ProjectStore } from './projects.ts';
import { TaskStore } from './tasks/store.ts';

let database: OpenedDatabase;
let pages: PageStore;
let projects: ProjectStore;
let client: Client;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  const tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, pages, tasks);
  const server = workspaceServer({ pages, tasks, projects });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  database.close();
});

/** Adds many pages in one transaction, which is much quicker. */
const seed = (add: () => void) => database.db.$client.transaction(add)();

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
    expect(await listPages({ parent_id: crypto.randomUUID() })).toEqual({
      text: 'No page has that id (it may be in the trash). list_pages shows them.',
      isError: true,
    });
    const orbit = projects.create('Orbit', '', []);
    expect(await listPages({ project: orbit.id, parent_id: empty.id })).toEqual(
      {
        text: 'That page is not in Orbit. Leave out the project, or pick a page inside it.',
        isError: true,
      },
    );
  });

  it('lists at most a few hundred pages and says how many are left', async () => {
    for (let i = 0; i < MAX_TREE_LINES + 20; i += 1)
      pages.create(null, `Page ${i}`);
    const { text } = await listPages();
    const lines = text.split('\n');
    expect(lines).toHaveLength(MAX_TREE_LINES + 1);
    expect(lines.at(-1)).toBe(
      '…and 20 more pages. List the pages inside one with parent_id, keep to a project with project, or find one with search_pages.',
    );
  });

  it('counts each page left out once, with the pages inside it', async () => {
    // The cap falls inside the third area.
    seed(() => {
      for (let area = 0; area < 3; area += 1) {
        const top = pages.create(null, `Area ${area}`);
        for (let note = 0; note < 200; note += 1) {
          const page = pages.create(top.id, `Note ${note}`);
          if (note === 199) pages.create(page.id, 'Deep');
        }
      }
    });
    // 606 pages, 202 lines per area (the area, 200 notes, one deep page).
    // 500 shown: 404 in the first two areas, then Area 2 and 95 notes.
    // Left: 105 notes and the deep page, 106.
    const lines = (await listPages()).text.split('\n');
    expect(lines).toHaveLength(MAX_TREE_LINES + 1);
    expect(lines.at(-1)).toMatch(/^…and 106 more pages\./);
    // With depth 1, only the three areas, each holding 201 pages.
    expect((await listPages({ depth: 1 })).text).toMatch(
      /^- Area 0 \(id: [^,]+, 201 more inside\)\n- Area 1 .+\n- Area 2 .+201 more inside\)$/,
    );
  });

  it('lists a chain thousands of pages deep', async () => {
    seed(() => {
      let parent: string | null = null;
      for (let i = 0; i < 5_000; i += 1)
        parent = pages.create(parent, `Level ${i}`).id;
    });
    const { text, isError } = await listPages({ depth: 1 });
    expect(isError).toBe(false);
    expect(text).toMatch(/^- Level 0 \(id: [^,]+, 4999 more inside\)$/);
    expect((await listPages()).text.split('\n')).toHaveLength(50);
  });

  it('stays quick in a workspace of 10,000 pages', async () => {
    seed(() => {
      const roots = Array.from(
        { length: 1_000 },
        (_, i) => pages.create(null, `Area ${i}`).id,
      );
      for (let i = 0; i < 9_000; i += 1)
        pages.create(roots[i % roots.length]!, `Note ${i}`);
    });
    // It walked every page once per parent: about a second at this size.
    expect(await typicalMsAsync(() => listPages())).toBeLessThan(250);
  }, 20_000);
});
