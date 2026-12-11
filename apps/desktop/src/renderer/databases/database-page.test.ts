// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import type { NoticeAction } from '../notice.ts';
import type { Shell } from '../shell.ts';
import { createDatabasePage, turnedText } from './database-page.ts';

const RECIPES = '00000000-0000-4000-8000-000000000001';
const SOUP = '00000000-0000-4000-8000-000000000002';
const STEW = '00000000-0000-4000-8000-000000000003';
const NEW = '00000000-0000-4000-8000-000000000004';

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

/** A window with Recipes open, two subpages, and a host that answers at once. */
function setup() {
  document.body.innerHTML = `
    <article id="page">
      <button id="page-database" aria-pressed="false">Database</button>
      <textarea id="page-title"></textarea>
      <section id="row-properties" hidden></section>
      <section id="database-rows" hidden></section>
    </article>`;
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notices: { text: string; action?: NoticeAction | undefined }[] = [];
  const opened: string[] = [];
  const errors: unknown[] = [];
  const shell = {
    api: {
      call: (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (method === 'databases.row') return Promise.resolve(null);
        if (method === 'pages.setDatabase') {
          const id = params.id as string;
          const stored = shell.pages.find((p) => p.id === id)!;
          return Promise.resolve({
            ...stored,
            isDatabase: params.isDatabase as boolean,
          });
        }
        return Promise.resolve(
          page(NEW, '', { parentId: params.parentId as string, position: 2 }),
        );
      },
      onHostEvent: () => () => {},
    },
    commands: createCommandRegistry(() => {}),
    connected: true,
    run: (work: Promise<unknown>) =>
      void work.catch((error: unknown) => errors.push(error)),
    showNotice: (text: string, action?: NoticeAction) =>
      notices.push({ text, action }),
    pages: [
      page(RECIPES, 'Recipes'),
      page(STEW, 'Stew', { parentId: RECIPES, position: 1 }),
      page(SOUP, 'Soup', { parentId: RECIPES, position: 0 }),
    ],
    current: { id: RECIPES } as { id: string } | undefined,
    renderTree: () => database.render(),
    openPage: (id: string) => {
      opened.push(id);
      return Promise.resolve();
    },
  };
  const database = createDatabasePage(shell as unknown as Shell);
  database.setConnected(true);
  shell.renderTree();
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const button = document.querySelector<HTMLButtonElement>('#page-database')!;
  const section = document.querySelector<HTMLElement>('#database-rows')!;
  const rowTitles = () =>
    [...section.querySelectorAll('.database-row')].map((b) => b.textContent);
  return {
    shell,
    calls,
    notices,
    opened,
    errors,
    settle,
    button,
    section,
    rowTitles,
  };
}

describe('database page', () => {
  it('turns a page into a database from its header, lists its rows and offers Undo', async () => {
    const { shell, button, section, rowTitles, notices, settle, errors } =
      setup();
    expect(section.hidden).toBe(true);

    button.click();
    await settle();

    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(section.hidden).toBe(false);
    expect(rowTitles()).toEqual(['Soup', 'Stew']);
    expect(section.querySelector('.database-rows-count')?.textContent).toBe(
      '2 rows',
    );
    expect(notices.at(-1)?.text).toBe(
      '“Recipes” is a database now, with 2 rows.',
    );

    notices.at(-1)?.action?.run();
    await settle();
    expect(shell.pages[0]?.isDatabase).toBe(false);
    expect(section.hidden).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(errors).toEqual([]);
  });

  it('runs Turn into database, New row and Turn into page from Ctrl+K', async () => {
    const { shell, calls, opened, rowTitles, settle } = setup();
    const can = (id: string) =>
      shell.commands.list().some((command) => command.id === id);
    expect(can('database.turnOn')).toBe(true);
    expect(can('database.turnOff')).toBe(false);
    expect(can('database.newRow')).toBe(false);

    shell.commands.run('database.turnOn');
    await settle();
    expect(can('database.turnOff')).toBe(true);

    shell.commands.run('database.newRow');
    await settle();
    expect(calls.at(-1)).toEqual({
      method: 'pages.create',
      params: { parentId: RECIPES },
    });
    expect(opened).toEqual([NEW]);
    // Back on the database, the new row is listed last.
    shell.current = { id: RECIPES };
    shell.renderTree();
    expect(rowTitles()).toEqual(['Soup', 'Stew', 'Untitled']);

    shell.commands.run('database.turnOff');
    await settle();
    expect(shell.pages[0]?.isDatabase).toBe(false);
  });

  it('moves between rows with the arrows and opens one with Enter', async () => {
    const { section, opened, settle } = setup();
    document.querySelector<HTMLButtonElement>('#page-database')!.click();
    await settle();
    const rows = [
      ...section.querySelectorAll<HTMLButtonElement>('.database-row'),
    ];
    expect(rows.map((row) => row.tabIndex)).toEqual([0, -1]);
    rows[0]!.focus();
    rows[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(document.activeElement).toBe(rows[1]);
    expect(rows.map((row) => row.tabIndex)).toEqual([-1, 0]);
    rows[1]!.click();
    expect(opened).toEqual([STEW]);
  });

  it('keeps the keyboard when the focused row goes or the database turns back', async () => {
    const { shell, section, settle } = setup();
    document.querySelector<HTMLButtonElement>('#page-database')!.click();
    await settle();
    const soup = section.querySelector<HTMLButtonElement>('.database-row')!;
    soup.focus();
    // Deleted elsewhere: the next row takes the keyboard.
    shell.pages = shell.pages.filter((p) => p.id !== SOUP);
    shell.renderTree();
    expect(document.activeElement?.textContent).toBe('Stew');

    // Turned back into a page elsewhere: the title takes it.
    shell.pages = shell.pages.map((p) => ({ ...p, isDatabase: false }));
    shell.renderTree();
    expect(section.hidden).toBe(true);
    expect(document.activeElement?.id).toBe('page-title');
  });

  it('leaves the rows drawn when nothing they show changed', async () => {
    const { shell, section, settle } = setup();
    document.querySelector<HTMLButtonElement>('#page-database')!.click();
    await settle();
    const before = section.querySelector('.database-row');
    shell.pages = shell.pages.map((p) =>
      p.id === RECIPES ? { ...p, title: 'Meals' } : p,
    );
    shell.renderTree();
    expect(section.querySelector('.database-row')).toBe(before);
    shell.pages = shell.pages.map((p) =>
      p.id === SOUP ? { ...p, title: 'Pea soup' } : p,
    );
    shell.renderTree();
    expect(section.querySelector('.database-row')?.textContent).toBe(
      'Pea soup',
    );
  });

  it('asks for a row page’s properties only when its parent is a database', async () => {
    const { shell, calls, settle } = setup();
    shell.current = { id: SOUP };
    shell.renderTree();
    await settle();
    expect(calls.some((c) => c.method === 'databases.row')).toBe(false);

    shell.pages[0] = { ...shell.pages[0]!, isDatabase: true };
    shell.renderTree();
    await settle();
    expect(calls.filter((c) => c.method === 'databases.row')).toEqual([
      { method: 'databases.row', params: { id: SOUP } },
    ]);
  });

  it('says what turning back did', () => {
    expect(turnedText(page(RECIPES, ''), 0)).toBe(
      '“Untitled” is a page again; its rows are subpages.',
    );
    expect(turnedText(page(RECIPES, 'Recipes', { isDatabase: true }), 1)).toBe(
      '“Recipes” is a database now, with 1 row.',
    );
  });
});
