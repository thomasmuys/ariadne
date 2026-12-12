import {
  DEFAULT_VIEW_SETTINGS,
  type DatabaseRow,
  type DatabaseView,
  type DatabaseViewSettings,
  type HostEvent,
  type Page,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { createCommandRegistry } from '../../commands/registry.ts';
import type { NoticeAction } from '../../notice.ts';
import type { Shell } from '../../shell.ts';
import { createDatabasePage } from '../database-page.ts';

/*
 * A window showing a database as a table, for the table's and the views'
 * tests, with a host that keeps properties, values and views in memory.
 */

export const DB = '00000000-0000-4000-8000-000000000001';
export const SOUP = '00000000-0000-4000-8000-000000000002';
export const STEW = '00000000-0000-4000-8000-000000000003';
export const NEW = '00000000-0000-4000-8000-000000000004';
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const STAGE = uuid(1);
export const MINUTES = uuid(2);
export const TRIED = uuid(3);
export const COOKING = uuid(10);
/** A date property, in a window set up `dated` (#910). */
export const SERVED = uuid(4);

const property = (
  id: string,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({ id, databaseId: DB, name, type, options });

export const page = (
  id: string,
  title: string,
  more: Partial<Page> = {},
): Page => ({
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

export const FIRST_VIEW = uuid(100);

/**
 * The host's views of the database: the first made on first read, every
 * change heard by every listener with the whole list, as the host does.
 */
function fakeViews(listeners: () => readonly ((event: HostEvent) => void)[]) {
  let list: DatabaseView[] = [];
  let made = 100;
  const emit = () => {
    for (const listener of listeners()) {
      listener({
        type: 'event',
        event: 'databases.viewsChanged',
        data: { databaseId: DB, views: structuredClone(list) },
      });
    }
  };
  const find = (id: unknown) => {
    const view = list.find((v) => v.id === id);
    if (!view) throw new Error('That view is gone.');
    return view;
  };
  const make = (name: string, settings?: DatabaseViewSettings) => ({
    id: uuid(made++),
    databaseId: DB,
    name,
    settings: structuredClone(settings ?? DEFAULT_VIEW_SETTINGS),
  });
  // As the host: the first view is made on first read, and heard.
  const ensure = () => {
    if (list.length > 0) return;
    list = [make('Table')];
    emit();
  };
  const handlers: Record<string, Handler> = {
    'databases.views': () => {
      ensure();
      return structuredClone(list);
    },
    'databases.createView': ({ name, after }) => {
      ensure();
      const view = make(name as string);
      const at = list.findIndex((v) => v.id === after);
      list.splice(at < 0 ? list.length : at + 1, 0, view);
      emit();
      return structuredClone(view);
    },
    'databases.updateView': ({ id, name, settings }) => {
      const view = find(id);
      if (typeof name === 'string') view.name = name;
      if (settings)
        view.settings = structuredClone(settings as DatabaseViewSettings);
      emit();
      return structuredClone(view);
    },
    'databases.duplicateView': ({ id }) => {
      const view = find(id);
      const copy = make(`${view.name} copy`, view.settings);
      list.splice(list.indexOf(view) + 1, 0, copy);
      emit();
      return structuredClone(copy);
    },
    'databases.moveView': ({ id, to }) => {
      const view = find(id);
      list = list.filter((v) => v !== view);
      list.splice(to as number, 0, view);
      emit();
      return structuredClone(list);
    },
    'databases.deleteView': ({ id }) => {
      const view = find(id);
      const position = list.indexOf(view);
      list = list.filter((v) => v !== view);
      emit();
      return { view: structuredClone(view), position };
    },
    'databases.restoreView': ({ snapshot }) => {
      const { view, position } = snapshot as {
        view: DatabaseView;
        position: number;
      };
      list.splice(position, 0, structuredClone(view));
      emit();
      return structuredClone(view);
    },
  };
  return {
    handlers,
    list: () => list,
    /** Another window renames view `id`. */
    renameElsewhere(id: string, name: string) {
      find(id).name = name;
      emit();
    },
    /** Another window changes view `id`'s settings. */
    changeElsewhere(id: string, change: Partial<DatabaseViewSettings>) {
      const view = find(id);
      view.settings = { ...view.settings, ...change };
      emit();
    },
    /** Another window deletes view `id`. */
    deleteElsewhere(id: string) {
      list = list.filter((v) => v.id !== id);
      emit();
    },
  };
}

/**
 * A window showing the Recipes database (Soup, Stew), and a host that keeps
 * its properties and values and answers at once, or when `hold` says.
 * `dated` adds a Served date: Soup from 14 to 16 December 2026, Stew none.
 */
export function setup({ dated = false } = {}) {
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
    ...(dated ? [property(SERVED, 'Served', 'date')] : []),
  ];
  const served = { start: '2026-12-14', end: '2026-12-16' };
  const values = new Map<string, DatabaseRow['values']>([
    [
      SOUP,
      {
        [STAGE]: COOKING,
        [MINUTES]: 25,
        ...(dated ? { [SERVED]: served } : {}),
      },
    ],
    [STEW, { [MINUTES]: 90 }],
  ]);
  const listeners: ((event: HostEvent) => void)[] = [];
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const opened: string[] = [];
  const errors: unknown[] = [];
  const rowOf = (id: string) => ({ ...row(id, { ...values.get(id) }) });
  const views = fakeViews(() => listeners);
  const handlers: Record<string, Handler> = {
    ...views.handlers,
    'databases.table': () => ({
      properties: structuredClone(properties),
      rows: [...values.keys()].map(rowOf),
    }),
    'databases.rows': ({ ids }) =>
      (ids as string[]).filter((id) => values.has(id)).map(rowOf),
    'databases.row': () => null,
    'databases.covers': ({ ids }) =>
      (ids as string[]).map((id) => ({
        id,
        src: id === SOUP ? 'ariadne-file://files/soup' : null,
      })),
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
    'databases.newRow': ({ databaseId }) => {
      values.set(NEW, {});
      return page(NEW, '', { parentId: databaseId as string, position: 2 });
    },
    'pages.delete': ({ id }) => {
      values.delete(id as string);
      shell.pages = shell.pages.filter((p) => p.id !== id);
      return { deleted: [id] };
    },
    'pages.untrash': () => ({ restored: [] }),
    // Many rows at once (#998).
    'databases.setMany': ({ rowIds, propertyId, value }) => {
      const id = propertyId as string;
      const before = (rowIds as string[]).map((rowId) => {
        const own = values.get(rowId) ?? {};
        const was = own[id] ?? null;
        if (value === null) delete own[id];
        else own[id] = value as PropertyValue;
        values.set(rowId, own);
        return { rowId, value: was };
      });
      return { changed: rowIds, before };
    },
    'databases.undoSetMany': ({ propertyId, before }) => {
      const id = propertyId as string;
      for (const { rowId, value } of before as {
        rowId: string;
        value: PropertyValue | null;
      }[]) {
        const own = values.get(rowId) ?? {};
        if (value === null) delete own[id];
        else own[id] = value;
      }
      return { changed: [] };
    },
    'databases.duplicateRows': ({ ids }) => ({
      created: (ids as string[]).map((_id, at) => uuid(200 + at)),
    }),
    'databases.trashRows': ({ ids }) => {
      const gone = new Set(ids as string[]);
      shell.pages = shell.pages.filter((p) => !gone.has(p.id));
      return { deleted: ids };
    },
    'databases.restoreRows': ({ ids }) => ({ restored: ids }),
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
        return () => {
          const at = listeners.indexOf(listener);
          if (at >= 0) listeners.splice(at, 1);
        };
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
    /** The host's answers by method, for a test to add or change one. */
    handlers,
    listeners,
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
    views,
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
      [...section.querySelectorAll('thead th:not(.db-select)')].map(
        (th) => th.textContent,
      ),
    label: (rowId: string, column: string) =>
      cell(rowId, column).getAttribute('aria-label'),
    can: (id: string) =>
      shell.commands.list().some((command) => command.id === id),
  };
}
