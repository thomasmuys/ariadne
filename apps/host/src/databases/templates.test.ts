import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { editPage, paragraph } from '../page-edit.ts';
import { PageStore } from '../pages.ts';
import { stateText } from '../search.ts';
import { Databases } from './databases.ts';

/* Row templates and the default one New starts from (#914). */

let database: OpenedDatabase;
let pages: PageStore;
let databases: Databases;
let bugs: string;
let rows: string[];

beforeEach(() => {
  database = openDatabase(':memory:');
  pages = new PageStore(database.db);
  databases = new Databases(database.db, pages);
  bugs = pages.create(null, 'Bugs').id;
  pages.setDatabase(bugs, true);
  rows = ['Crash on start', 'Typo'].map(
    (title) => pages.create(bugs, title).id,
  );
});
afterEach(() => database.close());

const text = (id: string) => stateText(pages.load(id));
const rowTitles = () => databases.table(bugs).rows.map((row) => row.title);

/** A template titled `title` holding `severity` and a line of text. */
function template(title: string, severity: string) {
  const property = databases
    .propertiesOf(bugs)
    .find((p) => p.name === 'Severity');
  const made = databases.templates.create(bugs, undefined, undefined);
  pages.rename(made.id, title);
  editPage(pages, made.id, (doc) =>
    doc
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .insert(0, [paragraph(`Steps for ${title}`)]),
  );
  if (property) {
    const choice = databases.rows.addChoice(property.id, severity);
    databases.rows.setValue(made.id, property.id, choice.id);
  }
  return made.id;
}

describe('row templates', () => {
  beforeEach(() => {
    databases.rows.addProperty(bugs, { name: 'Severity', type: 'select' });
  });

  it('are subpages marked as templates that views never count as rows', () => {
    const crash = template('Crash', 'High');

    expect(pages.list().find((p) => p.id === crash)).toMatchObject({
      parentId: bugs,
      isTemplate: true,
    });
    expect(rowTitles()).toEqual(['Crash on start', 'Typo']);
    expect(databases.rowsOf(bugs, [crash])).toEqual([]);
    expect(databases.templates.list(bugs)).toEqual({
      templates: [{ id: crash, title: 'Crash', icon: '' }],
      defaultId: null,
    });
    // Its page still shows the database's properties and its values.
    expect(databases.rows.row(crash)?.properties.map((p) => p.name)).toEqual([
      'Severity',
    ]);
  });

  it('start a new row with their title, icon, text and values', () => {
    const crash = template('Crash', 'High');
    pages.setIcon(crash, '🐞');
    const severity = databases.propertiesOf(bugs)[0]!;

    const row = databases.templates.newRow(bugs, crash, undefined);

    expect(row).toMatchObject({ parentId: bugs, title: 'Crash', icon: '🐞' });
    expect(row.isTemplate).toBe(false);
    expect(text(row.id)).toBe('Steps for Crash');
    const high = severity.options.choices?.find((c) => c.name === 'High');
    expect(databases.rows.row(row.id)?.values[severity.id]).toBe(high?.id);
    expect(rowTitles()).toEqual(['Crash on start', 'Typo', 'Crash']);
  });

  it('take a title given instead of their own', () => {
    const crash = template('Crash', 'High');
    expect(
      databases.templates.newRow(bugs, crash, undefined, 'Login fails').title,
    ).toBe('Login fails');
  });

  it('start New from the default one, and an empty row without it', () => {
    template('Crash', 'High');
    const typo = template('Typo', 'Low');

    expect(databases.templates.newRow(bugs, undefined, undefined).title).toBe(
      '',
    );
    expect(databases.templates.setDefault(bugs, typo).defaultId).toBe(typo);
    expect(databases.templates.newRow(bugs, undefined, undefined).title).toBe(
      'Typo',
    );
    // null asks for an empty row even with a default.
    const empty = databases.templates.newRow(bugs, null, undefined);
    expect(empty.title).toBe('');
    expect(text(empty.id)).toBe('');
    expect(databases.templates.setDefault(bugs, null).defaultId).toBeNull();
  });

  it('forget the default once it is trashed or no template any more', () => {
    const typo = template('Typo', 'Low');
    databases.templates.setDefault(bugs, typo);

    pages.trash.put(typo);
    expect(databases.templates.list(bugs)).toEqual({
      templates: [],
      defaultId: null,
    });
    expect(databases.templates.newRow(bugs, undefined, undefined).title).toBe(
      '',
    );
    pages.trash.untrash(typo);
    expect(databases.templates.list(bugs).defaultId).toBe(typo);

    // Unmarked, it is a row again, and New starts empty.
    pages.setTemplate(typo, false);
    expect(databases.templates.list(bugs).defaultId).toBeNull();
    expect(rowTitles()).toContain('Typo');
  });

  it('copy as a new template, after the others', () => {
    const crash = template('Crash', 'High');
    const copy = databases.templates.create(bugs, crash, undefined);

    expect(copy).toMatchObject({ title: 'Crash', isTemplate: true });
    expect(text(copy.id)).toBe('Steps for Crash');
    expect(databases.templates.list(bugs).templates.map((t) => t.id)).toEqual([
      crash,
      copy.id,
    ]);
  });

  it('refuse a row, another database’s template or a page that is no database', () => {
    const other = pages.create(null, 'Ideas').id;
    pages.setDatabase(other, true);
    const theirs = databases.templates.create(other, undefined, undefined);

    expect(() => databases.templates.newRow(bugs, rows[0], undefined)).toThrow(
      'That template is gone',
    );
    expect(() => databases.templates.setDefault(bugs, theirs.id)).toThrow(
      'That template is gone',
    );
    const page = pages.create(null, 'Notes').id;
    expect(() => databases.templates.list(page)).toThrow(
      'That page is not a database.',
    );
    expect(rowTitles()).toEqual(['Crash on start', 'Typo']);
  });

  it('get no ID number, and give none away', () => {
    const id = databases.rows.addProperty(bugs, { name: 'ID', type: 'id' });
    const crash = template('Crash', 'High');
    const numbers = () =>
      databases.table(bugs).rows.map((row) => row.values[id.id]);
    expect(numbers()).toEqual([1, 2]);

    expect(databases.rows.row(crash)?.values[id.id]).toBeUndefined();
    const row = databases.templates.newRow(bugs, crash, undefined);
    expect(databases.rows.row(row.id)?.values[id.id]).toBe(3);
  });
});
