// @vitest-environment happy-dom
import type { Page, RowTemplates } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoticeAction } from '../../notice.ts';
import type { Shell } from '../../shell.ts';
import { NewMenu } from './new-menu.ts';

/* New and its templates in a database's toolbar (#914). */

const BUGS = '10000000-0000-4000-8000-000000000001';
const CRASH = '10000000-0000-4000-8000-000000000002';
const TYPO = '10000000-0000-4000-8000-000000000003';
const COPY = '10000000-0000-4000-8000-000000000004';

const page = (id: string, title: string, more: Partial<Page> = {}): Page => ({
  id,
  parentId: null,
  title,
  icon: '',
  position: 0,
  isTemplate: false,
  isDatabase: false,
  projectId: null,
  updatedAt: '2026-12-12T08:00:00.000Z',
  ...more,
});

function setup() {
  let listed: RowTemplates = {
    templates: [
      { id: CRASH, title: 'Crash', icon: '🐞' },
      { id: TYPO, title: '', icon: '' },
    ],
    defaultId: CRASH,
  };
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const rows: (string | null | undefined)[] = [];
  const opened: string[] = [];
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const errors: unknown[] = [];
  const database = page(BUGS, 'Bugs', { isDatabase: true });
  const shell = {
    api: {
      call: (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (method === 'databases.templates') return Promise.resolve(listed);
        if (method === 'databases.setDefaultTemplate') {
          listed = { ...listed, defaultId: params.id as string | null };
          return Promise.resolve(listed);
        }
        if (method === 'databases.createTemplate') {
          return Promise.resolve(
            page(COPY, 'Crash', { parentId: BUGS, isTemplate: true }),
          );
        }
        if (method === 'pages.delete') {
          return Promise.resolve({ deleted: [params.id] });
        }
        return Promise.resolve(undefined);
      },
      onHostEvent: () => () => {},
    },
    connected: true,
    pages: [
      database,
      page(CRASH, 'Crash', { parentId: BUGS, isTemplate: true, icon: '🐞' }),
    ],
    unsaved: [],
    pendingRenames: new Map<string, string>(),
    run: (work: Promise<unknown>) =>
      void work.catch((error: unknown) => errors.push(error)),
    showError: (error: unknown) => errors.push(error),
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, action }),
    saveAll: () => Promise.resolve(true),
    refresh: () => Promise.resolve(),
    renderTree: () => {},
    showPages: () => {},
    openPage: (id: string) => {
      opened.push(id);
      return Promise.resolve();
    },
  };
  const menu = new NewMenu({
    shell: shell as unknown as Shell,
    database: () => database,
    newRow: (template) => rows.push(template),
  });
  document.body.replaceChildren(menu.element);
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const panel = () => document.querySelector<HTMLElement>('.db-new-menu')!;
  const items = () =>
    [...panel().querySelectorAll<HTMLElement>('.property-menu-item')].map(
      (item) => item.textContent,
    );
  const press = (words: string) =>
    [...panel().querySelectorAll<HTMLElement>('.property-menu-item')]
      .find((item) => item.textContent === words)!
      .click();
  return {
    menu,
    shell,
    calls,
    rows,
    opened,
    notices,
    errors,
    settle,
    panel,
    items,
    press,
  };
}

afterEach(() => document.body.replaceChildren());

describe('New in a database', () => {
  it('starts a row from the default template, and ▾ from any other', async () => {
    const t = setup();
    t.menu.element.querySelector<HTMLButtonElement>('.db-new-button')!.click();
    expect(t.rows).toEqual([undefined]);

    t.menu.element.querySelector<HTMLButtonElement>('.db-new-toggle')!.click();
    await t.settle();
    expect(t.items()).toEqual([
      'Empty row',
      '🐞CrashDefault',
      'Untitled',
      'New template',
    ]);
    // The keys start on Empty row and go down the list.
    expect(document.activeElement?.textContent).toBe('Empty row');
    t.panel().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(document.activeElement?.textContent).toBe('🐞CrashDefault');
    // Right and Left go along a template's line: its star, then its ….
    const key = (name: string) =>
      t
        .panel()
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: name, bubbles: true }),
        );
    key('ArrowRight');
    expect(document.activeElement?.classList).toContain('db-new-star');
    key('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Crash/);
    key('ArrowLeft');
    key('ArrowLeft');
    expect(document.activeElement?.textContent).toBe('🐞CrashDefault');
    // Down from a star goes to the next line.
    key('ArrowRight');
    key('ArrowDown');
    expect(document.activeElement?.textContent).toBe('Untitled');

    t.press('Untitled');
    expect(t.rows).toEqual([undefined, TYPO]);
    expect(t.menu.busy).toBe(false);
    // The keys go back to ▾, in case the row can't be added.
    expect(document.activeElement?.classList).toContain('db-new-toggle');

    t.menu.open();
    await t.settle();
    t.press('Empty row');
    expect(t.rows).toEqual([undefined, TYPO, null]);
    expect(t.errors).toEqual([]);
  });

  it('makes a template the default with its star, or none', async () => {
    const t = setup();
    t.menu.open();
    await t.settle();
    const stars = () => [
      ...t.panel().querySelectorAll<HTMLButtonElement>('.db-new-star'),
    ];
    expect(stars().map((s) => s.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
    ]);

    stars()[1]!.click();
    await t.settle();
    expect(t.calls).toContainEqual({
      method: 'databases.setDefaultTemplate',
      params: { databaseId: BUGS, id: TYPO },
    });
    expect(stars().map((s) => s.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
    ]);
    // The keys stay on the star pressed, though the list was drawn again.
    expect(document.activeElement).toBe(stars()[1]);

    stars()[1]!.click();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({ databaseId: BUGS, id: null });
  });

  it('edits, duplicates and deletes a template from its …', async () => {
    const t = setup();
    const more = () =>
      t.panel().querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    t.menu.open();
    await t.settle();

    more().click();
    expect(t.items()).toEqual([
      'Back to templates',
      'Edit template',
      'Stop using as default',
      'Duplicate template',
      'Delete template',
    ]);
    expect(document.activeElement?.textContent).toBe('Edit template');
    t.press('Edit template');
    await t.settle();
    expect(t.opened).toEqual([CRASH]);

    t.menu.open();
    await t.settle();
    more().click();
    t.press('Duplicate template');
    await t.settle();
    expect(t.calls).toContainEqual({
      method: 'databases.createTemplate',
      params: { databaseId: BUGS, from: CRASH },
    });
    expect(t.opened).toEqual([CRASH, COPY]);
    expect(t.shell.pages.map((p) => p.id)).toContain(COPY);

    t.menu.open();
    await t.settle();
    more().click();
    t.press('Delete template');
    await t.settle();
    expect(t.calls).toContainEqual({
      method: 'pages.delete',
      params: { id: CRASH },
    });
    expect(t.notices[0]?.text).toBe('Moved “Crash” to the trash.');
    expect(t.notices[0]?.action?.label).toBe('Undo');
    expect(t.errors).toEqual([]);
  });

  it('makes an empty template and opens it', async () => {
    const t = setup();
    t.menu.createTemplate();
    await t.settle();
    expect(t.calls).toContainEqual({
      method: 'databases.createTemplate',
      params: { databaseId: BUGS },
    });
    expect(t.opened).toEqual([COPY]);
  });
});
