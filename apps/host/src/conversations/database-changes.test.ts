import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArtifactStore } from '../artifacts/store.ts';
import { CommentStore } from '../comments.ts';
import { Databases } from '../databases/databases.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { recordChanges, type NewChange } from './changes.ts';
import { offered, ToolGate } from './tools.ts';
import { undoChange } from './undo.ts';

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let recorded: NewChange[];
let client: Client;
let recipes: string;
let stores: Parameters<typeof undoChange>[0];

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  const tasks = new TaskStore(database.db);
  const artifacts = new ArtifactStore(database.db);
  const comments = new CommentStore(database.db);
  stores = { db: database.db, pages, databases, tasks, artifacts, comments };
  recorded = [];
  const server = workspaceServer({
    pages,
    databases,
    tasks,
    around: recordChanges(stores, (change) => recorded.push(change)),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
  databases.rows.addProperty(recipes, { name: 'Minutes', type: 'number' });
  databases.rows.addProperty(recipes, { name: 'ID', type: 'id' });
});
afterEach(async () => {
  await client.close();
  pages.flushHistory();
  database.close();
});

const call = (name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });

function undoLast(): void {
  const change = recorded.at(-1);
  if (!change) throw new Error('Nothing recorded');
  void undoChange(stores, { targetId: change.ref.id, undo: change.undo });
}

const idOf = (title: string) =>
  pages.list().find((p) => p.title === title)?.id ?? '';
const minutes = () =>
  databases.table(recipes).properties.find((p) => p.name === 'Minutes');
const valueOf = (row: string) =>
  databases.rows.row(row)?.values[minutes()?.id ?? ''];

describe('the assistant’s database changes', () => {
  it('may read databases and change rows and properties', () => {
    const gate = new ToolGate(undefined);
    for (const name of [
      'list_databases',
      'get_database',
      'query_database',
      'add_rows',
      'update_rows',
      'add_property',
      'change_property',
      'delete_property',
      'create_template',
      'add_row_from_template',
      'set_default_template',
      'duplicate_database',
      'import_csv',
      'export_csv',
    ]) {
      expect(offered(name)).toBe(true);
      expect(gate.refusal(name, {})).toBeUndefined();
    }
  });

  it('takes back rows it added', async () => {
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup' }, { title: 'Salad' }],
    });
    expect(recorded.map((c) => [c.summary, c.ref.title])).toEqual([
      ['Added 2 rows to', 'Recipes'],
    ]);
    undoLast();
    expect(idOf('Soup')).toBe('');
    expect(idOf('Salad')).toBe('');
  });

  it('takes back templates, rows from them and the default it chose', async () => {
    await call('create_template', {
      database_id: recipes,
      title: 'Weeknight',
      make_default: true,
    });
    const template = idOf('Weeknight');
    await call('add_row_from_template', { database_id: recipes });
    expect(recorded.map((c) => [c.summary, c.ref.title])).toEqual([
      ['Added a row template to', 'Recipes'],
      ['Added 1 row to', 'Recipes'],
    ]);
    undoLast();
    expect(databases.table(recipes).rows).toEqual([]);

    await call('set_default_template', {
      database_id: recipes,
      template: null,
    });
    expect(recorded.at(-1)?.summary).toBe('Changed the default template of');
    undoLast();
    expect(databases.templates.list(recipes).defaultId).toBe(template);

    await call('create_template', { database_id: recipes, title: 'Party' });
    undoLast();
    expect(idOf('Party')).toBe('');
    expect(idOf('Weeknight')).toBe(template);
  });

  it('takes back a database it duplicated', async () => {
    await call('add_rows', { database_id: recipes, rows: [{ title: 'Soup' }] });
    await call('duplicate_database', { id: recipes, with_rows: true });
    const copy = idOf('Recipes copy');
    expect(recorded.at(-1)).toMatchObject({
      summary: 'Duplicated Recipes as',
      ref: { id: copy, title: 'Recipes copy' },
    });
    undoLast();
    expect(idOf('Recipes copy')).toBe('');
    expect(databases.table(recipes).rows.map((r) => r.title)).toEqual(['Soup']);
  });

  it('imports a CSV as a database, reads it back, and takes it back', async () => {
    const answer = await call('import_csv', {
      title: 'Teas',
      csv: 'Tea,Minutes,Kind\nSencha,2,Green\nAssam,4,Black\nGyokuro,2,Green\nDarjeeling,3,Black\n',
    });
    expect(JSON.stringify(answer)).toContain(
      'with 4 rows. Columns: Minutes (number), Kind (select).',
    );
    const teas = idOf('Teas');
    expect(recorded.at(-1)).toMatchObject({
      summary: 'Imported a CSV as',
      ref: { id: teas, title: 'Teas' },
    });
    const csv = await call('export_csv', { id: teas });
    expect(JSON.stringify(csv)).toContain(
      'Title,Minutes,Kind\\r\\nSencha,2,Green',
    );

    undoLast();
    expect(idOf('Teas')).toBe('');
  });

  it('takes back values it set, but not those changed since', async () => {
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 45 } },
        { title: 'Salad', properties: { Minutes: 10 } },
      ],
    });
    const [soup, salad] = [idOf('Soup'), idOf('Salad')];
    await call('update_rows', {
      rows: [
        { id: soup, title: 'Hot soup', properties: { Minutes: 50 } },
        { id: salad, properties: { Minutes: 12 } },
      ],
    });
    expect(recorded.at(-1)?.summary).toBe('Changed 2 rows of');
    // The user changes the salad again meanwhile.
    databases.rows.setValue(salad, minutes()?.id ?? '', 15);
    undoLast();
    expect(valueOf(soup)).toBe(45);
    expect(pages.list().find((p) => p.id === soup)?.title).toBe('Soup');
    expect(valueOf(salad)).toBe(15);
  });

  it('takes back a property added, changed or deleted', async () => {
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup', properties: { Minutes: 45 } }],
    });
    const soup = idOf('Soup');
    await call('add_property', {
      database_id: recipes,
      name: 'Vegan',
      type: 'checkbox',
    });
    expect(recorded.at(-1)?.summary).toBe('Added the property Vegan to');
    undoLast();
    expect(databases.table(recipes).properties.map((p) => p.name)).toEqual([
      'Minutes',
      'ID',
    ]);

    await call('change_property', {
      database_id: recipes,
      property: 'Minutes',
      name: 'Time',
    });
    undoLast();
    expect(minutes()?.name).toBe('Minutes');

    await call('change_property', {
      database_id: recipes,
      property: 'Minutes',
      type: 'checkbox',
    });
    expect(valueOf(soup)).toBe(true);
    undoLast();
    expect(minutes()?.type).toBe('number');
    expect(valueOf(soup)).toBe(45);

    await call('delete_property', {
      database_id: recipes,
      property: 'Minutes',
    });
    expect(recorded.at(-1)?.summary).toBe('Deleted the property Minutes from');
    expect(minutes()).toBeUndefined();
    undoLast();
    expect(valueOf(soup)).toBe(45);
    // A second undo finds it back already.
    undoLast();
    expect(valueOf(soup)).toBe(45);
  });

  it('takes back values that front matter set, beside the text', async () => {
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup', properties: { Minutes: 45 } }],
    });
    const soup = idOf('Soup');
    await call('append_to_page', {
      id: soup,
      markdown: '---\nMinutes: 50\n---\nServe hot.',
    });
    expect(recorded.slice(-2).map((c) => c.summary)).toEqual([
      'Added to',
      'Changed 1 row of',
    ]);
    expect(valueOf(soup)).toBe(50);
    undoLast();
    expect(valueOf(soup)).toBe(45);
  });
});

it('reads the saved properties and undoes both parts of a row version restore', async () => {
  await call('add_rows', {
    database_id: recipes,
    rows: [{ title: 'Soup', properties: { Minutes: 45 } }],
  });
  const id = idOf('Soup');
  const version = pages.keepVersion(id)!;
  await call('append_to_page', {
    id,
    markdown: '---\nMinutes: 50\n---\nServe hot.',
  });
  const args = { id, version_id: version.id };
  expect((await call('page_history', args)).content).toMatchObject([
    { text: expect.stringContaining('Minutes: 45') },
  ]);
  await call('restore_page_version', args);
  expect(valueOf(id)).toBe(45);
  expect(recorded.slice(-2).map((c) => c.undo.kind)).toEqual([
    'page-edited',
    'rows-updated',
  ]);
  undoLast();
  recorded.pop();
  undoLast();
  expect(valueOf(id)).toBe(50);
  expect((await call('read_page', { id })).content).toMatchObject([
    { text: expect.stringContaining('Serve hot.') },
  ]);
});
