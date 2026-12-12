import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { workspaceServer } from './mcp.ts';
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

async function createPage(args: Record<string, unknown>) {
  const result = (await client.callTool({
    name: 'create_page',
    arguments: args,
  })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

const parentOf = (title: string) =>
  pages.list().find((page) => page.title === title)?.parentId;

describe('create_page', () => {
  it('puts a page inside the parent given by id, and says where it went', async () => {
    const plans = pages.create(null, 'Plans');
    const made = await createPage({ title: 'Trip', parent_id: plans.id });
    const trip = pages.list().find((page) => page.title === 'Trip')!;
    expect(made).toEqual({
      text: `Created “Trip” (id: ${trip.id}), inside “Plans” (id: ${plans.id}).`,
      isError: false,
    });
    expect(trip.parentId).toBe(plans.id);
  });

  it('finds the parent by its title too, whatever its case', async () => {
    const plans = pages.create(null, 'Plans');
    expect(
      (await createPage({ title: 'Trip', parent_id: ' plans ' })).text,
    ).toMatch(/^Created “Trip” \(id: [\w-]+\), inside “Plans” \(id: /);
    expect(parentOf('Trip')).toBe(plans.id);
  });

  it('refuses a parent it cannot find instead of making a top-level page', async () => {
    pages.create(null, 'Plans');
    expect(await createPage({ title: 'Trip', parent_id: 'Plnas' })).toEqual({
      text: 'No page has the id or title “Plnas” (it may be in the trash). list_pages and search_pages find it.',
      isError: true,
    });
    expect(
      await createPage({ title: 'Trip', parent_id: crypto.randomUUID() }),
    ).toMatchObject({ isError: true });
    const trashed = pages.create(null, 'Old');
    pages.delete(trashed.id);
    expect(
      await createPage({ title: 'Trip', parent_id: trashed.id }),
    ).toMatchObject({ isError: true });
    expect(pages.list().map((page) => page.title)).toEqual(['Plans']);
  });

  it('asks which page is meant when several share the title', async () => {
    const work = pages.create(null, 'Work');
    const home = pages.create(null, 'Home');
    const first = pages.create(work.id, 'Notes');
    const second = pages.create(home.id, 'Notes');
    // The list follows the store's order, which depends on the parents' ids.
    const answer = await createPage({ title: 'Trip', parent_id: 'Notes' });
    expect(answer.isError).toBe(true);
    const [heading, ...named] = answer.text.split('\n');
    expect(heading).toBe(
      '2 pages are called “Notes”. Give the id of the one you mean:',
    );
    expect(named.sort()).toEqual(
      [
        `- Notes inside “Work” (id: ${first.id})`,
        `- Notes inside “Home” (id: ${second.id})`,
      ].sort(),
    );
    expect(parentOf('Trip')).toBeUndefined();
  });

  it('refuses a parent outside the project it was asked to use', async () => {
    projects.create('Orbit', '', []);
    pages.create(null, 'Plans');
    expect(
      await createPage({ title: 'Trip', parent_id: 'Plans', project: 'Orbit' }),
    ).toEqual({
      text: 'That parent page is not in Orbit. Leave out the project, or pick a parent inside it.',
      isError: true,
    });
    expect(parentOf('Trip')).toBeUndefined();
  });

  it('prefers a page to a database row of the same title, and names rows as rows', async () => {
    const recipes = pages.create(null, 'Recipes');
    pages.setDatabase(recipes.id, true);
    const row = pages.create(recipes.id, 'Notes');
    const notes = pages.create(null, 'Notes');
    await createPage({ title: 'Trip', parent_id: 'Notes' });
    expect(parentOf('Trip')).toBe(notes.id);
    pages.delete(notes.id);
    const other = pages.create(recipes.id, 'notes');
    expect((await createPage({ title: 'Walk', parent_id: 'Notes' })).text).toBe(
      [
        '2 pages are called “Notes”. Give the id of the one you mean:',
        `- Notes a row of “Recipes” (id: ${row.id})`,
        `- notes a row of “Recipes” (id: ${other.id})`,
      ].join('\n'),
    );
  });

  it('says how many more pages share a title past the ones it names', async () => {
    for (let i = 0; i < 12; i += 1) pages.create(null, 'Same');
    const answer = (await createPage({ title: 'Trip', parent_id: 'Same' }))
      .text;
    expect(answer.split('\n')).toHaveLength(12);
    expect(answer).toMatch(/^12 pages are called “Same”\..*\n…and 2 more\.$/s);
  });

  it('says a page without a parent is at the top level, of its project if any', async () => {
    const top = await createPage({ title: 'Loose' });
    expect(top.text).toMatch(
      /^Created “Loose” \(id: [\w-]+\), at the top level of the workspace\.$/,
    );
    const orbit = projects.create('Orbit', '', []);
    expect(
      (await createPage({ title: 'Boss', project: 'Orbit' })).text,
    ).toMatch(/^Created “Boss” \(id: [\w-]+\), at the top level of Orbit\.$/);
    expect(pages.list().find((page) => page.title === 'Boss')?.projectId).toBe(
      orbit.id,
    );
  });
});
