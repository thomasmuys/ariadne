// @vitest-environment happy-dom
import type {
  DatabaseRow,
  HostEvent,
  Page,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createCommandRegistry } from '../../commands/registry.ts';
import type { NoticeAction } from '../../notice.ts';
import type { Shell } from '../../shell.ts';
import { createDatabasePage } from '../database-page.ts';

const DB = '00000000-0000-4000-8000-000000000001';
const SOUP = '00000000-0000-4000-8000-000000000002';
const STEW = '00000000-0000-4000-8000-000000000003';
const NEW = '00000000-0000-4000-8000-000000000004';
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STAGE = uuid(1);
const MINUTES = uuid(2);
const TRIED = uuid(3);
const COOKING = uuid(10);

const property = (
  id: string,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({ id, databaseId: DB, name, type, options });

const page = (id: string, title: string, more: Partial<Page> = {}): Page => ({
  id,
  parentId: null,
  title,
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: false,
  projectId: null,
  updatedAt: '2026-12-11T00:00:00.000Z',
  ...more,
});

const row = (id: string, values: DatabaseRow['values']): DatabaseRow => ({
  id,
  title: '',
  values,
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
});

type Handler = (params: Record<string, unknown>) => unknown;

/**
 * A window showing the Recipes database (Soup, Stew), and a host that keeps
 * its properties and values and answers at once, or when `hold` says.
 */
function setup() {
  document.body.innerHTML = `
    <article id="page">
      <button id="page-database" aria-pressed="true">Database</button>
      <textarea id="page-title"></textarea>
      <section id="row-properties" hidden></section>
      <section id="database-table" hidden></section>
    </article>
    <aside id="row-peek" hidden></aside>
    <p id="notice"></p>`;
  const properties: Property[] = [
    property(STAGE, 'Stage', 'select', {
      choices: [{ id: COOKING, name: 'Cooking', color: 'blue' }],
    }),
    property(MINUTES, 'Minutes', 'number'),
    property(TRIED, 'Tried', 'checkbox'),
  ];
  const values = new Map<string, DatabaseRow['values']>([
    [SOUP, { [STAGE]: COOKING, [MINUTES]: 25 }],
    [STEW, { [MINUTES]: 90 }],
  ]);
  const listeners: ((event: HostEvent) => void)[] = [];
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const opened: string[] = [];
  const errors: unknown[] = [];
  const rowOf = (id: string) => ({ ...row(id, { ...values.get(id) }) });
  const handlers: Record<string, Handler> = {
    'databases.table': () => ({
      properties: structuredClone(properties),
      rows: [...values.keys()].map(rowOf),
    }),
    'databases.rows': ({ ids }) =>
      (ids as string[]).filter((id) => values.has(id)).map(rowOf),
    'databases.row': () => null,
    'databases.setValue': ({ rowId, propertyId, value }) => {
      const own = values.get(rowId as string) ?? {};
      if (value === null) delete own[propertyId as string];
      else own[propertyId as string] = value as PropertyValue;
      values.set(rowId as string, own);
      return { ...rowOf(rowId as string), databaseId: DB, properties };
    },
    'pages.create': ({ parentId }) => {
      values.set(NEW, {});
      return page(NEW, '', { parentId: parentId as string, position: 2 });
    },
    'pages.delete': ({ id }) => {
      values.delete(id as string);
      shell.pages = shell.pages.filter((p) => p.id !== id);
      return { deleted: [id] };
    },
    'pages.untrash': () => ({ restored: [] }),
  };
  /** Answers waiting for `release`, by method, while held. */
  const held: Record<string, (() => void)[]> = {};
  const shell = {
    api: {
      call: (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        const answer = () => handlers[method]?.(params) ?? null;
        if (!held[method]) return Promise.resolve(answer());
        return new Promise((resolve) =>
          held[method]!.push(() => resolve(answer())),
        );
      },
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.push(listener);
        return () => {};
      },
      openWebLink: () => Promise.resolve(),
    },
    commands: createCommandRegistry(() => {}),
    connected: true,
    run: (work: Promise<unknown>) =>
      void work.catch((error: unknown) => errors.push(error)),
    showError: (error: unknown) => errors.push(error),
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, action }),
    pages: [
      page(DB, 'Recipes', { isDatabase: true }),
      page(STEW, 'Stew', { parentId: DB, position: 1 }),
      page(SOUP, 'Soup', { parentId: DB, position: 0, icon: '🍲' }),
    ],
    pendingRenames: new Map<string, string>(),
    unsaved: [],
    dropSession: () => {},
    current: {
      id: DB,
      editor: { commands: { focus: () => opened.push('editor') } },
    },
    renderTree: () => database.render(),
    saveAll: () => Promise.resolve(true),
    refresh: () => {
      database.render();
      return Promise.resolve();
    },
    openPage: (id: string) => {
      opened.push(id);
      return Promise.resolve();
    },
  };
  const database = createDatabasePage(shell as unknown as Shell);
  database.setConnected(true);
  shell.renderTree();
  const section = document.querySelector<HTMLElement>('#database-table')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const cell = (rowId: string, column: string) =>
    section.querySelector<HTMLButtonElement>(
      `tr[data-id="${rowId}"] .db-cell[data-column="${column}"]`,
    )!;
  const key = (target: Element, name: string, more: KeyboardEventInit = {}) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, ...more }),
    );
  return {
    shell,
    database,
    section,
    calls,
    notices,
    opened,
    errors,
    values,
    properties,
    settle,
    cell,
    key,
    hold: (method: string) => (held[method] = []),
    release: (method: string) => {
      for (const answer of held[method] ?? []) answer();
      delete held[method];
    },
    emit: (rows: string[] | null) => {
      for (const listener of listeners) {
        listener({
          type: 'event',
          event: 'databases.changed',
          data: { databaseId: DB, rows },
        });
      }
    },
    titles: () =>
      [...section.querySelectorAll('tbody .db-title')].map(
        (b) => b.textContent,
      ),
    headings: () =>
      [...section.querySelectorAll('thead th')].map((th) => th.textContent),
    label: (rowId: string, column: string) =>
      cell(rowId, column).getAttribute('aria-label'),
    can: (id: string) =>
      shell.commands.list().some((command) => command.id === id),
  };
}

afterEach(() => {
  localStorage.clear();
});

describe('database table', () => {
  it('shows a title column and one column per property, a row per row page', async () => {
    const t = setup();
    await t.settle();
    expect(t.section.hidden).toBe(false);
    expect(t.headings()).toEqual(['Title', 'Stage', 'Minutes', 'Tried', '']);
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
    expect(t.label(SOUP, STAGE)).toBe('Stage: Cooking');
    expect(t.label(STEW, MINUTES)).toBe('Minutes: 90');
    expect(t.label(STEW, TRIED)).toBe('Tried');
    expect(t.cell(STEW, TRIED).getAttribute('aria-checked')).toBe('false');
    expect(
      t.section.querySelector('table')?.getAttribute('aria-rowcount'),
    ).toBe('3');
    expect(t.errors).toEqual([]);
  });

  it('moves cell to cell with the arrows, Home, End, J and K', async () => {
    const t = setup();
    await t.settle();
    const soup = t.cell(SOUP, 'title');
    expect(soup.tabIndex).toBe(0);
    soup.focus();
    t.key(soup, 'ArrowRight');
    expect(document.activeElement).toBe(t.cell(SOUP, STAGE));
    t.key(document.activeElement!, 'j');
    expect(document.activeElement).toBe(t.cell(STEW, STAGE));
    t.key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(t.cell(STEW, TRIED));
    t.key(document.activeElement!, 'ArrowUp');
    expect(document.activeElement).toBe(t.cell(SOUP, TRIED));
    t.key(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(soup);
    t.key(soup, 'k');
    expect(document.activeElement).toBe(soup);
    expect(t.cell(STEW, 'title').tabIndex).toBe(-1);
    // Ctrl+K moves the same way.
    t.shell.commands.run('database.nextRow');
    expect(document.activeElement).toBe(t.cell(STEW, 'title'));
  });

  it('opens a row with Enter, peeks with Space, and Escape leaves', async () => {
    const t = setup();
    await t.settle();
    const soup = t.cell(SOUP, 'title');
    soup.focus();
    t.key(soup, 'Enter');
    await t.settle();
    expect(t.opened).toEqual([SOUP]);

    soup.focus();
    t.key(soup, ' ');
    const peek = document.querySelector<HTMLElement>('#row-peek')!;
    expect(peek.hidden).toBe(false);
    expect(peek.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      'Soup',
    );
    // The peek follows the keyboard down the table.
    t.key(soup, 'ArrowDown');
    expect(peek.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      'Stew',
    );
    // Escape closes the peek first, then leaves the table.
    t.key(document.activeElement!, 'Escape');
    expect(peek.hidden).toBe(true);
    expect(document.activeElement).toBe(t.cell(STEW, 'title'));
    t.key(document.activeElement!, 'Escape');
    expect(t.opened.at(-1)).toBe('editor');
  });

  it('edits a number in its cell and ticks a checkbox, keeping the focus', async () => {
    const t = setup();
    await t.settle();
    const minutes = t.cell(STEW, MINUTES);
    minutes.focus();
    t.key(minutes, 'Enter');
    const field = t.section.querySelector<HTMLInputElement>('.property-field')!;
    expect(document.activeElement).toBe(field);
    field.value = '75';
    t.key(field, 'Enter');
    await t.settle();
    expect(t.values.get(STEW)?.[MINUTES]).toBe(75);
    expect(t.label(STEW, MINUTES)).toBe('Minutes: 75');
    expect(document.activeElement).toBe(t.cell(STEW, MINUTES));

    t.key(document.activeElement!, 'ArrowRight');
    t.key(document.activeElement!, ' ');
    await t.settle();
    expect(t.values.get(STEW)?.[TRIED]).toBe(true);
    expect(t.cell(STEW, TRIED).getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(t.cell(STEW, TRIED));
  });

  it('picks an option from the property block’s menu', async () => {
    const t = setup();
    await t.settle();
    t.cell(STEW, STAGE).click();
    const field =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    expect(document.activeElement).toBe(field);
    t.key(field, 'Enter');
    await t.settle();
    expect(t.values.get(STEW)?.[STAGE]).toBe(COOKING);
    expect(t.label(STEW, STAGE)).toBe('Stage: Cooking');
  });

  it('takes a value off with Delete and puts it back with Undo', async () => {
    const t = setup();
    await t.settle();
    const minutes = t.cell(SOUP, MINUTES);
    minutes.focus();
    t.key(minutes, 'Delete');
    await t.settle();
    expect(t.values.get(SOUP)?.[MINUTES]).toBeUndefined();
    expect(t.label(SOUP, MINUTES)).toBe('Minutes: Empty');
    expect(t.notices.at(-1)?.text).toBe('Minutes cleared.');
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(t.values.get(SOUP)?.[MINUTES]).toBe(25);
  });

  it('renames a row in its title cell with F2', async () => {
    const t = setup();
    await t.settle();
    const soup = t.cell(SOUP, 'title');
    soup.focus();
    t.key(soup, 'F2');
    const field = t.section.querySelector<HTMLInputElement>('.property-field')!;
    expect(field.value).toBe('Soup');
    field.value = 'Pea soup';
    t.key(field, 'Enter');
    await t.settle();
    expect(t.shell.pendingRenames.get(SOUP)).toBe('Pea soup');
    expect(t.titles()).toEqual(['🍲Pea soup', 'Stew']);
    expect(document.activeElement).toBe(t.cell(SOUP, 'title'));
  });

  it('reads again only the rows a change names, and never redraws under a field', async () => {
    const t = setup();
    await t.settle();
    const drawn = t.cell(SOUP, MINUTES);
    t.values.set(STEW, { [MINUTES]: 120 });
    t.emit([STEW]);
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'databases.rows',
      params: { databaseId: DB, ids: [STEW] },
    });
    expect(t.label(STEW, MINUTES)).toBe('Minutes: 120');
    // Cells are filled in place: the one drawn before is the same button.
    expect(t.cell(SOUP, MINUTES)).toBe(drawn);

    t.cell(STEW, MINUTES).click();
    const field = t.section.querySelector<HTMLInputElement>('.property-field')!;
    field.value = '5';
    t.values.set(STEW, { [MINUTES]: 130 });
    t.emit([STEW]);
    await t.settle();
    expect(field.isConnected).toBe(true);
    t.key(field, 'Escape');
    expect(t.label(STEW, MINUTES)).toBe('Minutes: 130');
  });

  it('keeps a value being sent over an older answer that lands after it', async () => {
    const t = setup();
    await t.settle();
    t.hold('databases.rows');
    t.emit([SOUP]);
    t.cell(SOUP, TRIED).click();
    t.release('databases.rows');
    await t.settle();
    expect(t.cell(SOUP, TRIED).getAttribute('aria-checked')).toBe('true');
  });

  it('adds a row at the end with its title ready to type, and a property from the last column', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.newRow');
    await t.settle();
    // The new row's title cell is a field, ready to type.
    const field = t.section.querySelector<HTMLInputElement>(
      `tr[data-id="${NEW}"] .property-field`,
    );
    expect(document.activeElement).toBe(field);
    t.key(field!, 'Escape');
    expect(t.titles()).toEqual(['🍲Soup', 'Stew', 'Untitled']);

    t.section.querySelector<HTMLButtonElement>('.db-add-property')!.click();
    expect(document.querySelector('.property-popover')).not.toBeNull();
  });

  it('shows the calculation chosen for a column and keeps it', async () => {
    const t = setup();
    await t.settle();
    const sum = t.section.querySelector<HTMLButtonElement>(
      `.db-calc[data-column="${MINUTES}"]`,
    )!;
    expect(sum.textContent).toBe('Calculate');
    sum.click();
    const item = [
      ...document.querySelectorAll<HTMLElement>(
        '[role="menuitemradio"], [role="menuitem"]',
      ),
    ].find((i) => i.textContent?.includes('Sum'))!;
    item.click();
    await t.settle();
    expect(sum.textContent).toBe('Sum 115');
    expect(localStorage.getItem('ariadne.databaseCalculations')).toContain(
      'sum',
    );
    // A change elsewhere totals again.
    t.values.set(STEW, { [MINUTES]: 10 });
    t.emit([STEW]);
    await t.settle();
    expect(sum.textContent).toBe('Sum 35');
  });

  it('deletes a row from Ctrl+K, moving on, with Undo', async () => {
    const t = setup();
    await t.settle();
    t.cell(SOUP, 'title').focus();
    t.shell.commands.run('database.deleteRow');
    await t.settle();
    await t.settle();
    expect(t.titles()).toEqual(['Stew']);
    expect(document.activeElement).toBe(t.cell(STEW, 'title'));
    expect(t.notices.at(-1)?.text).toBe('Moved “Soup” to the trash.');
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(t.calls.at(-1)?.method).toBe('pages.untrash');
  });

  it('offers its commands only while the keyboard is in the table', async () => {
    const t = setup();
    await t.settle();
    expect(t.can('database.editCell')).toBe(false);
    t.cell(SOUP, MINUTES).focus();
    expect(t.can('database.editCell')).toBe(true);
    expect(t.can('database.clearCell')).toBe(true);
    t.cell(SOUP, 'title').focus();
    expect(t.can('database.clearCell')).toBe(false);
    document.querySelector<HTMLTextAreaElement>('#page-title')!.focus();
    expect(t.can('database.editCell')).toBe(false);
  });

  it('turns cells off while the host is away, keeping the focus, and reads again on return', async () => {
    const t = setup();
    await t.settle();
    const minutes = t.cell(SOUP, MINUTES);
    minutes.focus();
    t.database.setConnected(false);
    expect(document.activeElement).toBe(minutes);
    expect(minutes.getAttribute('aria-disabled')).toBe('true');
    t.key(minutes, 'Enter');
    expect(t.section.querySelector('.property-field')).toBeNull();
    t.database.setConnected(true);
    await t.settle();
    expect(minutes.getAttribute('aria-disabled')).toBeNull();
    expect(t.calls.filter((c) => c.method === 'databases.table')).toHaveLength(
      2,
    );
  });
});
