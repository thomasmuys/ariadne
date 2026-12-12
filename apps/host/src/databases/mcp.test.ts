import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { Databases } from './databases.ts';

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let client: Client;
let recipes: string;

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
  recipes = pages.create(null, 'Recipes').id;
  pages.setDatabase(recipes, true);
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

/** Adds the properties most tests use. */
async function shape(): Promise<void> {
  for (const [name, type, extra] of [
    ['Stage', 'select', { options: ['Idea', 'Done'] }],
    ['Minutes', 'number', {}],
    ['Tags', 'multiSelect', {}],
    ['Served', 'date', {}],
    ['Vegan', 'checkbox', {}],
  ] as const) {
    const added = await call('add_property', {
      database_id: recipes,
      name,
      type,
      ...extra,
    });
    expect(added.isError).toBe(false);
  }
}

const idOf = (title: string) =>
  pages.list().find((p) => p.title === title)?.id ?? '';

describe('database tools', () => {
  it('lists databases and reads one’s properties', async () => {
    await shape();
    expect((await call('list_databases', {})).text).toBe(
      `- Recipes (id: ${recipes}): 0 rows, 5 properties`,
    );
    const read = (await call('get_database', { id: recipes })).text;
    expect(read).toContain('# Recipes\n\n0 rows.');
    expect(read).toContain('- Stage (Select; options: Idea, Done) id: ');
    expect(read).toContain('- Vegan (Checkbox) id: ');
    const plain = pages.create(null, 'Plain').id;
    expect(await call('get_database', { id: plain })).toEqual({
      text: 'That page is not a database.',
      isError: true,
    });
  });

  it('adds rows with values, new options and front matter, all or none', async () => {
    await shape();
    const added = await call('add_rows', {
      database_id: recipes,
      rows: [
        {
          title: 'Soup',
          properties: { stage: 'Done', Minutes: '45', Tags: ['Hot', 'Quick'] },
          markdown: 'Boil water.',
        },
        {
          title: 'Salad',
          markdown:
            '---\nMinutes: 10\nVegan: yes\nServed: 2026-12-11\n---\n\nChop.',
        },
      ],
    });
    expect(added.isError).toBe(false);
    expect(added.text).toContain('Added 2 rows to Recipes:');
    const soup = databases.rows.row(idOf('Soup'));
    const [stage, minutes, tags] = soup?.properties ?? [];
    expect(soup?.values[minutes?.id ?? '']).toBe(45);
    expect(tags?.options.choices?.map((c) => c.name)).toEqual(['Hot', 'Quick']);
    expect(
      stage?.options.choices?.find((c) => c.id === soup?.values[stage.id])
        ?.name,
    ).toBe('Done');

    const salad = (await call('read_page', { id: idOf('Salad') })).text;
    expect(salad).toBe(
      [
        '---',
        'Stage:',
        'Minutes: 10',
        'Tags:',
        'Served: 2026-12-11',
        'Vegan: true',
        '---',
        '',
        '# Salad',
        '',
        'Chop.',
      ].join('\n'),
    );

    const bad = await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Bread' },
        { title: 'Cake', properties: { Minutes: 'long' } },
      ],
    });
    expect(bad).toEqual({ text: 'Minutes takes a number.', isError: true });
    expect(idOf('Bread')).toBe('');
    const unknown = await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Pie', properties: { Colour: 'red' } }],
    });
    expect(unknown.text).toBe(
      'This database has no property Colour. Its properties: Stage, Minutes, Tags, Served, Vegan.',
    );
  });

  it('reads front matter back the same, and sets properties from it alone', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup', properties: { Stage: 'Idea', Tags: ['A, b'] } }],
    });
    const soup = idOf('Soup');
    const read = (await call('read_page', { id: soup })).text;
    const front = read.slice(0, read.indexOf('# Soup'));
    const before = databases.rows.row(soup);
    const versions = pages.history(soup).length;
    expect(
      (await call('append_to_page', { id: soup, markdown: front })).text,
    ).toBe('Set the properties.');
    expect(databases.rows.row(soup)?.values).toEqual(before?.values);
    expect(pages.history(soup)).toHaveLength(versions);

    const changed = front.replace('Stage: Idea', 'Stage: Done');
    await call('append_to_page', { id: soup, markdown: `${changed}More.` });
    const after = (await call('read_page', { id: soup })).text;
    expect(after).toContain('Stage: Done');
    expect(after).toContain('Tags: ["A, b"]');
    expect(after.endsWith('# Soup\n\nMore.')).toBe(true);
  });

  it('makes a page inside a database a row, with its front matter', async () => {
    await shape();
    const made = await call('create_page', {
      title: 'Stew',
      parent_id: recipes,
      markdown: '---\nMinutes: 90\n---\nSlow.',
    });
    expect(made).toEqual({
      text: `Created “Stew” (id: ${idOf('Stew')}), as a row of the database “Recipes” (id: ${recipes}).`,
      isError: false,
    });
    const stew = databases.rows.row(idOf('Stew'));
    expect(Object.values(stew?.values ?? {})).toEqual([90]);
    // Outside a database, a dividing line stays as it is.
    await call('create_page', { title: 'Note', markdown: '---\nA: b\n---\n' });
    expect((await call('read_page', { id: idOf('Note') })).text).toContain(
      'A: b',
    );
  });

  it('queries rows with filters, a sort and pages', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [
        {
          title: 'Soup',
          properties: { Minutes: 45, Stage: 'Done', Tags: ['Hot'] },
        },
        {
          title: 'Salad',
          properties: { Minutes: 10, Tags: ['Cold', 'Quick'] },
        },
        { title: 'Stew', properties: { Minutes: 90, Stage: 'Done' } },
        { title: 'Toast', properties: {} },
      ],
    });
    const done = await call('query_database', {
      id: recipes,
      filter: {
        join: 'and',
        items: [{ property: 'stage', operator: 'is', value: 'done' }],
      },
      sorts: [{ property: 'Minutes', direction: 'descending' }],
    });
    expect(done.text).toBe(
      [
        'Rows 1 to 2 of 2 in Recipes.',
        '',
        `- Stew (id: ${idOf('Stew')}) | Stage: Done | Minutes: 90`,
        `- Soup (id: ${idOf('Soup')}) | Stage: Done | Minutes: 45 | Tags: Hot`,
      ].join('\n'),
    );
    const quick = await call('query_database', {
      id: recipes,
      filter: {
        join: 'and',
        items: [
          { property: 'Tags', operator: 'contains', value: 'quick' },
          { property: 'Minutes', operator: 'less_than', value: '30' },
        ],
      },
    });
    expect(quick.text).toContain('Rows 1 to 1 of 1');
    expect(quick.text).toContain('- Salad');
    const empty = await call('query_database', {
      id: recipes,
      filter: {
        join: 'and',
        items: [{ property: 'Minutes', operator: 'is_empty' }],
      },
    });
    expect(empty.text).toContain('- Toast');
    const paged = await call('query_database', {
      id: recipes,
      sorts: [{ property: 'title' }],
      limit: 2,
      offset: 1,
    });
    expect(paged.text).toMatch(
      /^Rows 2 to 3 of 4 in Recipes\. Next page: offset 3\.\n\n- Soup .*\n- Stew /,
    );
    const problem = async (item: Record<string, unknown>) =>
      (
        await call('query_database', {
          id: recipes,
          filter: { join: 'and', items: [item] },
        })
      ).text;
    expect(await problem({ property: 'Minutes', operator: 'is' })).toBe(
      'Minutes compares with a number.',
    );
    expect(
      await problem({ property: 'Stage', operator: 'is', value: 'Later' }),
    ).toBe('Stage has no such option.');
    expect(
      await problem({ property: 'Tags', operator: 'is', value: 'Hot' }),
    ).toBe("Tags (Multi-select) can't be filtered with is.");
    expect(await problem({ property: 'Cost', operator: 'is_empty' })).toBe(
      'This database has no property Cost. Its properties: Stage, Minutes, Tags, Served, Vegan.',
    );
  });

  it('queries with or, groups and search, and totals what it finds', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 45, Vegan: true } },
        { title: 'Salad', properties: { Minutes: 10, Tags: ['Quick'] } },
        { title: 'Stew', properties: { Minutes: 90, Stage: 'Done' } },
      ],
    });
    // Vegan, or done and longer than an hour: Soup and Stew.
    const found = await call('query_database', {
      id: recipes,
      filter: {
        join: 'or',
        items: [
          { property: 'Vegan', operator: 'is', value: true },
          {
            join: 'and',
            conditions: [
              { property: 'Stage', operator: 'is', value: 'Done' },
              { property: 'Minutes', operator: 'greater_than', value: 60 },
            ],
          },
        ],
      },
      calculate: [
        { property: 'Minutes', calculation: 'sum' },
        { property: 'Vegan', calculation: 'percent_checked' },
        { property: 'title', calculation: 'count' },
      ],
    });
    expect(found.text).toBe(
      [
        'Rows 1 to 2 of 2 in Recipes.',
        '',
        `- Soup (id: ${idOf('Soup')}) | Minutes: 45 | Vegan: Yes`,
        `- Stew (id: ${idOf('Stew')}) | Stage: Done | Minutes: 90`,
        '',
        'Minutes sum: 135',
        'Vegan percent checked: 50%',
        'Title count: 2',
      ].join('\n'),
    );
    const searched = await call('query_database', {
      id: recipes,
      search: 'quick',
      calculate: [{ property: 'Minutes', calculation: 'average' }],
    });
    expect(searched.text).toContain('Rows 1 to 1 of 1');
    expect(searched.text).toContain('Minutes average: 10');
    expect(
      (
        await call('query_database', {
          id: recipes,
          calculate: [{ property: 'Stage', calculation: 'sum' }],
        })
      ).text,
    ).toBe(
      'Stage has no sum. It has: count, empty, filled, percent_empty, percent_filled, unique.',
    );
  });

  it('updates many rows in one call, or none on a bad value', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup' }, { title: 'Salad' }],
    });
    const [soup, salad] = [idOf('Soup'), idOf('Salad')];
    const updated = await call('update_rows', {
      rows: [
        { id: soup, title: 'Hot soup', properties: { Vegan: true } },
        {
          id: salad,
          properties: { Minutes: 5, Served: '2026-12-11 → 2026-12-12' },
        },
      ],
    });
    expect(updated.text).toBe('Updated 2 rows.');
    expect(pages.list().find((p) => p.id === soup)?.title).toBe('Hot soup');
    const values = Object.values(databases.rows.row(salad)?.values ?? {});
    expect(values).toHaveLength(2);
    expect(values).toEqual(
      expect.arrayContaining([5, { start: '2026-12-11', end: '2026-12-12' }]),
    );
    const bad = await call('update_rows', {
      rows: [
        { id: soup, title: 'Cold soup', properties: { Minutes: 1 } },
        { id: salad, properties: { Served: 'soon' } },
      ],
    });
    expect(bad).toEqual({ text: 'Served takes a date.', isError: true });
    expect(pages.list().find((p) => p.id === soup)?.title).toBe('Hot soup');
    expect(Object.keys(databases.rows.row(soup)?.values ?? {})).toHaveLength(1);
  });

  it('changes and deletes properties by name', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 45 } },
        { title: 'Toast', properties: { Minutes: 2 } },
      ],
    });
    const renamed = await call('change_property', {
      database_id: recipes,
      property: 'minutes',
      name: 'Time',
      number_format: 'comma',
    });
    expect(renamed.text).toMatch(
      /^Changed Minutes: now Time \(Number; format: comma\) id: .*\.$/,
    );
    const retyped = await call('change_property', {
      database_id: recipes,
      property: 'Time',
      type: 'checkbox',
    });
    expect(retyped.text).toContain('now Time (Checkbox)');
    const deleted = await call('delete_property', {
      database_id: recipes,
      property: 'Time',
    });
    expect(deleted.text).toMatch(
      /^Deleted Time from Recipes, with its values in \d+ rows?\.$/,
    );
    expect((await call('get_database', { id: recipes })).text).not.toContain(
      'Time',
    );
    expect(
      (
        await call('add_property', {
          database_id: recipes,
          name: 'Size',
          type: 'text',
          options: ['S'],
        })
      ).text,
    ).toBe('A Text property has no options.');
    const refused = await call('add_property', {
      database_id: recipes,
      name: 'Course',
      type: 'select',
      options: ['Starter', ''],
    });
    expect(refused.isError).toBe(true);
    // All or nothing: the property is not left behind without its options.
    expect((await call('get_database', { id: recipes })).text).not.toContain(
      'Course',
    );
  });

  it('saves a view and reads rows through it', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 45, Stage: 'Done' } },
        { title: 'Salad', properties: { Minutes: 10 } },
        { title: 'Stew', properties: { Minutes: 90, Stage: 'Done' } },
      ],
    });
    const created = await call('create_view', {
      database_id: recipes,
      name: '  Done  first ',
      filter: {
        join: 'and',
        items: [{ property: 'Stage', operator: 'is', value: 'Done' }],
      },
      sorts: [{ property: 'Minutes', direction: 'descending' }],
      hide: ['Tags'],
    });
    expect(created.isError).toBe(false);
    expect(created.text).toMatch(
      /^Created view “Done first” \(id: [0-9a-f-]+\)\.\n- Done first \(id: [0-9a-f-]+\): table; 1 filter \(and\); sorted by Minutes descending; hides Tags$/,
    );
    const read = (await call('get_database', { id: recipes })).text;
    expect(read).toMatch(
      /Views:\n- Table \(id: [0-9a-f-]+\): table; every row\n- Done first /,
    );

    const through = await call('query_database', {
      id: recipes,
      view: 'done first',
    });
    expect(through.text).toContain('Rows 1 to 2 of 2');
    expect(through.text).toMatch(/- Stew .*\n- Soup /);
    const resorted = await call('query_database', {
      id: recipes,
      view: 'Done first',
      sorts: [{ property: 'title' }],
    });
    expect(resorted.text).toMatch(/- Soup .*\n- Stew /);
    expect(
      (await call('query_database', { id: recipes, view: 'Nope' })).text,
    ).toBe('This database has no view Nope. Its views: Table, Done first.');
    expect(
      (
        await call('create_view', {
          database_id: recipes,
          name: 'Odd',
          hide: ['Colour'],
        })
      ).text,
    ).toMatch(/^This database has no property Colour\./);
  });

  it('saves a board grouped by a property, or by the first it can', async () => {
    await shape();
    const board = await call('create_view', {
      database_id: recipes,
      name: 'By stage',
      layout: 'board',
    });
    expect(board.text).toMatch(/: board grouped by Stage; every row$/);
    const list = await call('create_view', {
      database_id: recipes,
      name: 'List',
      layout: 'list',
      group_by: 'Stage',
    });
    expect(list.text).toMatch(/: list grouped by Stage; every row$/);
    const refused = await call('create_view', {
      database_id: recipes,
      name: 'Odd',
      layout: 'board',
      group_by: 'Minutes',
    });
    expect(refused.text).toMatch(/^Minutes can't group rows/);
  });

  it('saves a calendar or timeline by a date, or by the first it can', async () => {
    await shape();
    const calendar = await call('create_view', {
      database_id: recipes,
      name: 'Served',
      layout: 'calendar',
    });
    expect(calendar.text).toMatch(/: calendar by Served; every row$/);
    const timeline = await call('create_view', {
      database_id: recipes,
      name: 'Plan',
      layout: 'timeline',
      date_by: 'served',
      timeline_zoom: 'month',
    });
    expect(timeline.text).toMatch(/: timeline by Served; every row$/);
    const id = /\(id: ([^)]+)\)/.exec(timeline.text)?.[1];
    const saved = databases.views.list(recipes).find((v) => v.id === id);
    expect(saved?.settings.timelineZoom).toBe('month');
    expect(saved?.settings.calendarRange).toBe('month');
    const refused = await call('create_view', {
      database_id: recipes,
      name: 'Odd',
      layout: 'calendar',
      date_by: 'Minutes',
    });
    expect(refused.text).toMatch(/^Minutes can't place rows in time/);
  });
});

describe('relations and people (#1139)', () => {
  it('adds a two-way relation, links rows by title, and reads titles back', async () => {
    const cooks = pages.create(null, 'Cooks').id;
    pages.setDatabase(cooks, true);
    pages.create(cooks, 'Ada');
    const added = await call('add_property', {
      database_id: recipes,
      name: 'Cook',
      type: 'relation',
      links_to: cooks,
      two_way: true,
    });
    expect(added.isError).toBe(false);
    expect((await call('get_database', { id: recipes })).text).toContain(
      `- Cook (Relation; links to: rows of Cooks (id: ${cooks}, two-way)) id: `,
    );
    expect((await call('get_database', { id: cooks })).text).toContain(
      '- Recipes (Relation; links to: rows of Recipes',
    );
    const rows = await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup', properties: { Cook: ['ada'], Who: null } }],
    });
    expect(rows.isError).toBe(true);
    await call('add_property', {
      database_id: recipes,
      name: 'Who',
      type: 'person',
    });
    await call('add_rows', {
      database_id: recipes,
      rows: [{ title: 'Soup', properties: { Cook: ['ada'], Who: ['me'] } }],
    });
    expect((await call('query_database', { id: recipes })).text).toContain(
      '- Soup (id: ',
    );
    expect((await call('query_database', { id: recipes })).text).toContain(
      '| Cook: Ada | Who: You',
    );
    expect((await call('query_database', { id: cooks })).text).toContain(
      '| Recipes: Soup',
    );
  });

  it('refuses a relation without a target, or two-way to tasks', async () => {
    expect(
      (
        await call('add_property', {
          database_id: recipes,
          name: 'Bad',
          type: 'relation',
        })
      ).text,
    ).toContain('Say what the relation links to');
    expect(
      (
        await call('add_property', {
          database_id: recipes,
          name: 'Bad',
          type: 'relation',
          links_to: 'tasks',
          two_way: true,
        })
      ).text,
    ).toContain(
      'Only a relation to a database’s rows or a project’s tasks is two-way',
    );
  });

  it('lists people a person property can name', async () => {
    expect((await call('list_people', {})).text).toBe('- You: me');
  });

  it('adds a rollup over a relation, reads it and changes it', async () => {
    await shape();
    const menus = pages.create(null, 'Menus').id;
    pages.setDatabase(menus, true);
    await call('add_property', {
      database_id: menus,
      name: 'Dishes',
      type: 'relation',
      links_to: recipes,
    });
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 20, Vegan: true } },
        { title: 'Pie', properties: { Minutes: 45 } },
      ],
    });
    await call('add_rows', {
      database_id: menus,
      rows: [{ title: 'Sunday', properties: { Dishes: ['Soup', 'Pie'] } }],
    });
    const added = await call('add_property', {
      database_id: menus,
      name: 'Time',
      type: 'rollup',
      rollup_relation: 'Dishes',
      rollup_property: 'Minutes',
      rollup_function: 'sum',
    });
    expect(added.isError).toBe(false);
    expect((await call('get_database', { id: menus })).text).toContain(
      '- Time (Rollup; rolls up: Sum of Minutes through Dishes) id: ',
    );
    expect((await call('query_database', { id: menus })).text).toContain(
      'Time: 65',
    );
    const changed = await call('change_property', {
      database_id: menus,
      property: 'Time',
      rollup_property: 'Vegan',
      rollup_function: 'percent_checked',
    });
    expect(changed.text).toContain('Percent checked of Vegan through Dishes');
    expect((await call('query_database', { id: menus })).text).toContain(
      'Time: 50%',
    );
    const refused = await call('add_property', {
      database_id: menus,
      name: 'Bad',
      type: 'rollup',
      rollup_relation: 'Dishes',
      rollup_property: 'Stage',
      rollup_function: 'sum',
    });
    expect(refused.text).toContain("Sum can't sum up Stage");
    await call('add_property', {
      database_id: menus,
      name: 'Todo',
      type: 'relation',
      links_to: 'tasks',
    });
    const overTasks = await call('add_property', {
      database_id: menus,
      name: 'Bad',
      type: 'rollup',
      rollup_relation: 'Todo',
      rollup_property: 'Status',
      rollup_function: 'count',
    });
    expect(overTasks.text).toContain('reads their title');
  });

  it('adds a formula, reads its values and changes it (#913)', async () => {
    await shape();
    await call('add_rows', {
      database_id: recipes,
      rows: [
        { title: 'Soup', properties: { Minutes: 20, Vegan: true } },
        { title: 'Pie', properties: { Minutes: 45 } },
      ],
    });
    const added = await call('add_property', {
      database_id: recipes,
      name: 'Hours',
      type: 'formula',
      formula: 'round(prop("Minutes") / 60, 2)',
    });
    expect(added.isError).toBe(false);
    expect((await call('get_database', { id: recipes })).text).toContain(
      '- Hours (Formula; formula: round(prop("Minutes") / 60, 2); gives number) id: ',
    );
    const rows = (await call('query_database', { id: recipes })).text;
    expect(rows).toContain('Hours: 0.33');
    expect(rows).toContain('Hours: 0.75');
    const changed = await call('change_property', {
      database_id: recipes,
      property: 'Hours',
      formula: 'if(prop("Vegan"), "Vegan", "Not vegan")',
    });
    expect(changed.text).toContain('gives text');
    const filtered = await call('query_database', {
      id: recipes,
      filter: {
        join: 'and',
        items: [{ property: 'Hours', operator: 'is', value: 'Vegan' }],
      },
    });
    expect(filtered.text).toContain('Soup');
    expect(filtered.text).not.toContain('Pie');
    const refused = await call('add_property', {
      database_id: recipes,
      name: 'Bad',
      type: 'formula',
      formula: 'prop("Minuts") * 2',
    });
    expect(refused.text).toBe(
      'This database has no property “Minuts”. Did you mean Minutes?',
    );
  });
});
