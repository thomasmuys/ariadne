import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { stateText } from '../search.ts';
import { TaskStore } from '../tasks/store.ts';
import { Databases } from './databases.ts';

/* Row templates and database copies for agents (#914). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let client: Client;
let bugs: string;

beforeEach(async () => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  const server = workspaceServer({
    pages,
    databases,
    tasks: new TaskStore(database.db),
  });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  bugs = pages.create(null, 'Bugs').id;
  pages.setDatabase(bugs, true);
  databases.rows.addProperty(bugs, { name: 'Severity', type: 'select' });
});
afterEach(async () => {
  await client.close();
  pages.flushHistory();
  database.close();
});

async function call(name: string, args: Record<string, unknown>) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

describe('template tools', () => {
  it('make a template, list it and start rows from it', async () => {
    const made = await call('create_template', {
      database_id: bugs,
      title: 'Crash',
      properties: { Severity: 'High' },
      markdown: '## Steps\n\n1. Open it',
      make_default: true,
    });
    expect(made.isError).toBe(false);
    const crash = databases.templates.list(bugs).templates[0]!.id;
    expect(made.text).toBe(
      `Added the template Crash (id: ${crash}) to Bugs, as its default.`,
    );
    expect((await call('get_database', { id: bugs })).text).toContain(
      `Row templates:\n- Crash (id: ${crash}), the default`,
    );
    // Templates are no rows.
    expect((await call('query_database', { id: bugs })).text).toBe(
      'No rows of Bugs match.',
    );

    const added = await call('add_row_from_template', {
      database_id: bugs,
      title: 'Login crash',
    });
    expect(added.isError).toBe(false);
    const row = pages.list().find((p) => p.title === 'Login crash')!;
    expect(stateText(pages.load(row.id))).toContain('Open it');
    expect((await call('query_database', { id: bugs })).text).toContain(
      '- Login crash (id: ',
    );
    expect((await call('query_database', { id: bugs })).text).toContain(
      'Severity: High',
    );

    expect(
      await call('add_row_from_template', {
        database_id: bugs,
        template: 'Typo',
      }),
    ).toEqual({
      text: 'This database has no template Typo. get_database lists its templates.',
      isError: true,
    });
  });

  it('choose the default template by title, or none', async () => {
    await call('create_template', { database_id: bugs, title: 'Typo' });
    const typo = databases.templates.list(bugs).templates[0]!.id;
    expect(
      (
        await call('set_default_template', {
          database_id: bugs,
          template: 'typo',
        })
      ).text,
    ).toBe('New rows of Bugs start from Typo now.');
    expect(databases.templates.list(bugs).defaultId).toBe(typo);
    expect(
      (
        await call('set_default_template', {
          database_id: bugs,
          template: null,
        })
      ).text,
    ).toBe('New rows of Bugs start empty now.');
    expect(databases.templates.list(bugs).defaultId).toBeNull();
  });

  it('duplicate a database with or without its rows', async () => {
    pages.create(bugs, 'Typo in title');
    const without = await call('duplicate_database', {
      id: bugs,
      with_rows: false,
    });
    const copy = pages.list().find((p) => p.title === 'Bugs copy')!;
    expect(without.text).toBe(
      `Copied Bugs without its rows as Bugs copy (id: ${copy.id}).`,
    );
    expect(databases.table(copy.id).rows).toEqual([]);

    await call('duplicate_database', { id: bugs, with_rows: true });
    const copies = pages.list().filter((p) => p.title === 'Bugs copy');
    const full = copies.find((p) => p.id !== copy.id)!;
    expect(databases.table(full.id).rows.map((r) => r.title)).toEqual([
      'Typo in title',
    ]);
  });
});
