// @vitest-environment happy-dom
import type { FolderEntry, Page, Project } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFileBrowser,
  linePrompt,
  type FileBrowserOptions,
} from './file-browser.ts';
import { pageChoices } from './parts/link-panel.ts';
import { SEARCH_PAUSE_MS } from './parts/search.ts';

const P1 = '00000000-0000-4000-a000-000000000001';
const NOW = '2026-12-10T00:00:00.000Z';

const project = (folders: string[]): Project => ({
  id: P1,
  name: 'Game',
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: folders.map((path) => ({ path, missing: path.includes('gone') })),
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
});

let n = 100;
const page = (title: string, parentId: string | null = null): Page => ({
  id: `00000000-0000-4000-a000-${String((n += 1)).padStart(12, '0')}`,
  parentId,
  title,
  position: n,
  isTemplate: false,
  isDatabase: false,
  icon: '',
  projectId: P1,
  updatedAt: NOW,
});

const folder = (path: string): FolderEntry => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'folder',
});
const file = (path: string): FolderEntry => ({ ...folder(path), kind: 'file' });

/** A promise the test settles by hand, for answers that come late. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}

const tick = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function setup(listings: Record<string, FolderEntry[]>) {
  const folders = { ...listings };
  const pages = [page('Design'), page('Story')];
  pages.push(page('Levels', pages[0]!.id));
  const call = vi.fn(
    async (method: string, params: unknown): Promise<unknown> => {
      const { path, query } = params as { path?: string; query?: string };
      if (method === 'projectFiles.list')
        return { entries: folders[path!] ?? [], truncated: false };
      if (method === 'projectFiles.search')
        return {
          files: [
            {
              name: 'Main.ts',
              path: '/work/game/src/Main.ts',
              folder: '/work/game',
              within: 'src/Main.ts',
            },
          ].filter((found) => found.name.toLowerCase().includes(query!)),
          truncated: false,
        };
      if (method === 'projectFiles.searchText')
        return {
          hits: query!.includes('spawn')
            ? [
                {
                  path: '/work/game/src/Main.ts',
                  folder: '/work/game',
                  within: 'src/Main.ts',
                  line: 42,
                  text: '    spawnWave(3);',
                  marks: [{ start: 4, end: 9 }],
                },
              ]
            : [],
          truncated: false,
          folders: [
            {
              folder: '/work/game',
              state: 'ready',
              files: 1,
              leftOut: { tooLarge: 0, binary: 0, notText: 0 },
            },
          ],
        };
      return { pageId: (params as { pageId: string }).pageId };
    },
  );
  const api = {
    call,
    openFolder: vi.fn(async () => undefined),
    openProjectFile: vi.fn(async () => undefined),
  };
  const openPage = vi.fn();
  const editProjects = vi.fn();
  const askAgent = vi.fn();
  const errors: unknown[] = [];
  const browser = createFileBrowser({
    api: api as unknown as FileBrowserOptions['api'],
    pages: () => pages,
    openPage,
    editProjects,
    askAgent,
    onError: (error) => errors.push(error),
  });
  document.body.replaceChildren(browser.element);
  const root = browser.element;
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)]
      .filter((e) => !e.closest('[hidden]'))
      .map((e) => e.textContent);
  const press = (label: string) => {
    const target = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === label || b.getAttribute('aria-label') === label,
    );
    if (!target) throw new Error(`No button ${label}`);
    target.click();
    return target;
  };
  return {
    browser,
    root,
    api,
    call,
    folders,
    pages,
    openPage,
    askAgent,
    errors,
    texts,
    press,
  };
}

const GAME = {
  '/work/game': [folder('/work/game/src'), file('/work/game/README.md')],
  '/work/game/src': [file('/work/game/src/Main.ts')],
};

beforeEach(() => {
  vi.useRealTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the Files section', () => {
  it('shows each linked folder open, and reads a folder inside when it opens', async () => {
    const { browser, call, texts, press } = setup(GAME);
    browser.show(project(['/work/game', '/mnt/gone']));
    await tick();
    expect(texts('.file-roots > li > .file-row .file-folder')).toEqual([
      '/work/game',
      '/mnt/gone',
    ]);
    // A folder that is not there can't open, so nothing asks the host for it.
    expect(call).toHaveBeenCalledTimes(1);
    expect(texts('.file-name')).toEqual([
      '/work/game',
      'src',
      'README.md',
      '/mnt/gone',
    ]);
    const src = press('src');
    expect(src.getAttribute('aria-expanded')).toBe('true');
    await tick();
    expect(texts('.file-name')).toContain('Main.ts');
    press('src');
    expect(texts('.file-name')).not.toContain('Main.ts');
  });

  it('opens a file in its app, or shows it in its folder', async () => {
    const { browser, api, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    press('README.md');
    press('Show README.md in its folder');
    expect(api.openProjectFile.mock.calls).toEqual([
      [{ path: '/work/game/README.md', show: false }],
      [{ path: '/work/game/README.md', show: true }],
    ]);
    press('Show /work/game in the file manager');
    expect(api.openFolder).toHaveBeenCalledWith('/work/game');
  });

  it('reads open folders again when shown, keeping rows, open folders and focus', async () => {
    const { browser, folders, root, texts, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    press('src');
    await tick();
    const row = root.querySelector<HTMLButtonElement>(
      '[data-focus-key="file:/work/game/src/Main.ts"]',
    )!;
    row.focus();
    folders['/work/game/src'] = [
      file('/work/game/src/Main.ts'),
      file('/work/game/src/menu.ts'),
    ];
    browser.show(project(['/work/game']));
    await tick();
    expect(texts('.file-name')).toEqual([
      '/work/game',
      'src',
      'Main.ts',
      'menu.ts',
      'README.md',
    ]);
    expect(document.activeElement).toBe(row);
  });

  it('leaves a folder out of search from its right-click menu, and searches it again', async () => {
    const { browser, call, folders, root } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    const choose = () =>
      root
        .querySelector<HTMLElement>('.file-folder-menu [role=menuitem]')!
        .click();
    const src = root.querySelector<HTMLButtonElement>(
      '[data-focus-key="folder:/work/game/src"]',
    )!;
    // The linked folder itself has no such menu: Settings switches it off.
    const top = root.querySelector('[data-focus-key="folder:/work/game"]')!;
    top.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(
      root.querySelector('.file-folder-menu')?.hasAttribute('hidden'),
    ).toBe(true);

    src.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, detail: 1 }),
    );
    const menu = root.querySelector<HTMLElement>('.file-folder-menu')!;
    expect(menu.hidden).toBe(false);
    expect(menu.textContent).toBe('Leave out of search');
    folders['/work/game'] = [
      { ...folder('/work/game/src'), leftOut: true },
      file('/work/game/README.md'),
    ];
    choose();
    expect(menu.hidden).toBe(true);
    expect(call).toHaveBeenCalledWith('projectFiles.leaveOut', {
      projectId: P1,
      path: '/work/game/src',
      leftOut: true,
    });
    await tick();
    expect(src.textContent).toBe('srcLeft out of search');
    expect(document.activeElement).toBe(src);

    src.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(menu.textContent).toBe('Search it again');
    folders['/work/game'] = GAME['/work/game'];
    choose();
    expect(call).toHaveBeenLastCalledWith('projectFiles.leaveOut', {
      projectId: P1,
      path: '/work/game/src',
      leftOut: false,
    });
    await tick();
    expect(src.textContent).toBe('src');
  });

  it('keeps open folders when another folder is linked', async () => {
    const { browser, texts, press } = setup({
      ...GAME,
      '/work/art': [file('/work/art/ship.png')],
    });
    browser.show(project(['/work/game']));
    await tick();
    const src = press('src');
    await tick();
    browser.update(project(['/work/game', '/work/art']));
    await tick();
    expect(src.isConnected).toBe(true);
    expect(texts('.file-name')).toEqual([
      '/work/game',
      'src',
      'Main.ts',
      'README.md',
      '/work/art',
      'ship.png',
    ]);
  });

  it('draws only the newest listing, and nothing after it is hidden', async () => {
    const { browser, call, texts } = setup(GAME);
    const first = later<unknown>();
    const second = later<unknown>();
    const third = later<unknown>();
    call
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise);
    browser.show(project(['/work/game']));
    browser.show(project(['/work/game']));
    second.settle({ entries: [file('/work/game/new.txt')], truncated: false });
    first.settle({ entries: [file('/work/game/old.txt')], truncated: false });
    await tick();
    expect(texts('.file-name')).toEqual(['/work/game', 'new.txt']);
    browser.show(project(['/work/game']));
    browser.hide();
    third.settle({ entries: [file('/work/game/late.txt')], truncated: false });
    await tick();
    expect(texts('.file-name')).toEqual(['/work/game', 'new.txt']);
  });

  it('says why a folder shows nothing', async () => {
    const { browser, call, texts } = setup({ '/work/empty': [] });
    browser.show(project(['/work/empty']));
    await tick();
    expect(texts('.file-hint')).toEqual(['Empty folder.']);
    call.mockRejectedValueOnce(
      new Error('bad_request: /work/empty is not on this computer right now.'),
    );
    browser.show(project(['/work/empty']));
    await tick();
    expect(texts('.file-hint')).toEqual([
      '/work/empty is not on this computer right now.',
    ]);
  });

  it('offers to link a folder when the project has none', () => {
    const { browser, root, texts, press } = setup({});
    browser.show(project([]));
    expect(texts('.hint')).toEqual(['No folders linked yet.']);
    expect(root.querySelector<HTMLElement>('.file-search')?.hidden).toBe(true);
    press('Link folder…');
  });
});

describe('finding files by name', () => {
  it('lists matches with where they are, and goes back to the tree when emptied', async () => {
    vi.useFakeTimers();
    const { browser, root, call, texts } = setup(GAME);
    browser.show(project(['/work/game']));
    const field = root.querySelector<HTMLInputElement>('.file-search')!;
    field.value = 'main';
    field.dispatchEvent(new Event('input'));
    field.value = 'mai';
    field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    // One search for what was typed once typing paused.
    expect(
      call.mock.calls.filter(([method]) => method === 'projectFiles.search'),
    ).toEqual([['projectFiles.search', { projectId: P1, query: 'mai' }]]);
    expect(texts('[aria-label="Files found by name"] .file-item')).toEqual([
      'Main.tssrc',
    ]);
    expect(root.querySelector<HTMLElement>('.file-roots')?.hidden).toBe(true);
    field.value = 'zzz';
    field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect(texts('.file-results .file-hint')).toEqual([
      'No file names have “zzz” in them.',
      'No files have “zzz” in them.',
    ]);
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(field.value).toBe('');
    expect(root.querySelector<HTMLElement>('.file-roots')?.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('.file-results')?.hidden).toBe(true);
  });
});

describe('linking a file into a page', () => {
  it('lists the project’s pages, adds the chip to the one chosen and opens it', async () => {
    const { browser, root, call, pages, openPage, texts, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    press('Link README.md in a page');
    const panel = root.querySelector<HTMLElement>('.file-link-panel')!;
    expect(panel.getAttribute('aria-label')).toBe('Link README.md in a page');
    expect(document.activeElement).toBe(panel.querySelector('input'));
    expect(texts('.file-link-pages button')).toEqual([
      'Design',
      'Levels',
      'Story',
    ]);
    const find = panel.querySelector('input')!;
    find.value = 'lev';
    find.dispatchEvent(new Event('input'));
    expect(texts('.file-link-pages button')).toEqual(['Levels']);
    find.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await tick();
    expect(call).toHaveBeenCalledWith('projectFiles.linkInPage', {
      projectId: P1,
      path: '/work/game/README.md',
      pageId: pages[2]!.id,
    });
    expect(openPage).toHaveBeenCalledWith(pages[2]!.id);
    expect(root.querySelector('.file-link-panel')).toBeNull();
  });

  it('links a found line as a chip that keeps the line', async () => {
    vi.useFakeTimers();
    const { browser, root, call, pages, texts, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await vi.advanceTimersByTimeAsync(0);
    const field = root.querySelector<HTMLInputElement>('.file-search')!;
    field.value = 'spawn';
    field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect(texts('.file-line-item')).toEqual(['42spawnWave(3);']);
    press('Link Main.ts:42 in a page');
    const panel = root.querySelector<HTMLElement>('.file-link-panel')!;
    expect(panel.closest('.file-line')).not.toBeNull();
    expect(texts('.file-link-title')).toEqual(['Link Main.ts:42 in…']);
    // Escape gives the focus back to the line's own button.
    panel.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Link Main.ts:42 in a page',
    );
    press('Link Main.ts:42 in a page');
    press('Story');
    await vi.advanceTimersByTimeAsync(0);
    expect(call).toHaveBeenCalledWith('projectFiles.linkInPage', {
      projectId: P1,
      path: '/work/game/src/Main.ts',
      pageId: pages[1]!.id,
      line: 42,
    });
  });

  it('asks an agent about a found line, with the file and line in the prompt', async () => {
    vi.useFakeTimers();
    const { browser, root, askAgent, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await vi.advanceTimersByTimeAsync(0);
    const field = root.querySelector<HTMLInputElement>('.file-search')!;
    field.value = 'spawn';
    field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    press('Ask an agent about Main.ts:42');
    expect(askAgent).toHaveBeenCalledWith(
      P1,
      '/work/game/src/Main.ts:42, which reads:\n> spawnWave(3);\n\n',
    );
  });

  it('writes the prompt for a found line, cutting a long line short', () => {
    expect(linePrompt({ path: '/a/b.cs', line: 7, text: '  ' })).toBe(
      '/a/b.cs:7\n\n',
    );
    const long = linePrompt({
      path: '/a/b.cs',
      line: 7,
      text: 'x'.repeat(900),
    });
    expect(long).toBe(`/a/b.cs:7, which reads:\n> ${'x'.repeat(500)}\n\n`);
    expect(
      linePrompt({ path: '/a/b.cs', line: 7, text: 'a\rb\u001b[31mc\td' }),
    ).toBe('/a/b.cs:7, which reads:\n> a b [31mc\td\n\n');
  });

  it('closes on Escape and gives the focus back', async () => {
    const { browser, root, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    const link = press('Link README.md in a page');
    root
      .querySelector('.file-link-panel input')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(root.querySelector('.file-link-panel')).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it('reports a link the host refuses, and keeps the panel open', async () => {
    const { browser, root, call, errors, openPage, press } = setup(GAME);
    browser.show(project(['/work/game']));
    await tick();
    press('Link README.md in a page');
    call.mockRejectedValueOnce(new Error('bad_request: Page not found'));
    press('Story');
    await tick();
    expect(errors).toHaveLength(1);
    expect(openPage).not.toHaveBeenCalled();
    expect(root.querySelector('.file-link-panel')).not.toBeNull();
  });
});

describe('pageChoices', () => {
  it('lists pages in tree order with their depth, or flat while filtered', () => {
    const a = page('Alpha');
    const b = page('Beta', a.id);
    const c = page('');
    expect(
      pageChoices([c, b, a], '').map(({ page: p, depth }) => [p.title, depth]),
    ).toEqual([
      ['Alpha', 0],
      ['Beta', 1],
      ['', 0],
    ]);
    expect(
      pageChoices([c, b, a], 'BET').map(({ page: p, depth }) => [
        p.title,
        depth,
      ]),
    ).toEqual([['Beta', 0]]);
    expect(pageChoices([c], 'untitled')).toHaveLength(1);
  });
});
