// @vitest-environment happy-dom
import type {
  HostEvent,
  Page,
  Project,
  SharedEntry,
  SharedFolderState,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { fakeShared } from './fake-shared.ts';
import { createSharedList, type SharedListOptions } from './shared-list.ts';

const ID = '7d3d0c1e-0b5a-4f0e-9a51-0e8f6a0c2b11';
const ROOT = '/docs/Ariadne/Game';
const TOKEN = '6a0f3a52-3f0e-4b6f-9b0e-2b8a1f9c1d10';

const project = { id: ID, name: 'Game' } as Project;
const ready: SharedFolderState = {
  projectId: ID,
  state: 'ready',
  path: ROOT,
  files: 3,
  more: false,
  newFiles: 1,
  searchInside: true,
};

const entry = (
  path: string,
  kind: SharedEntry['kind'] = 'file',
  isNew = false,
): SharedEntry => ({
  name: path.split('/').pop() ?? path,
  path,
  kind,
  ...(kind === 'file' ? { size: 10 } : {}),
  addedAt: new Date().toISOString(),
  new: isNew,
});

/** What the host holds, by folder. */
let folders: Map<string, SharedEntry[]>;
let calls: { method: string; params: Record<string, unknown> }[];
let notices: { text: string; action?: NoticeAction | undefined }[];
let listeners: ((event: HostEvent) => void)[];
let trashed: string[];
let errors: unknown[];
let opened: string[];
const PAGE_ID = '4b1e2c3d-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
const projectPages = [
  { id: PAGE_ID, title: 'Design notes', projectId: ID, parentId: null },
] as unknown as Page[];

beforeEach(() => {
  localStorage.clear();
  folders = new Map([
    [
      ROOT,
      [
        entry(`${ROOT}/shots`, 'folder'),
        entry(`${ROOT}/notes.md`),
        entry(`${ROOT}/report.pdf`, 'file', true),
      ],
    ],
    [`${ROOT}/shots`, [entry(`${ROOT}/shots/one.png`)]],
  ]);
  calls = [];
  notices = [];
  listeners = [];
  trashed = [];
  errors = [];
  opened = [];
});

afterEach(() => {
  document.body.replaceChildren();
});

async function host(
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  calls.push({ method, params });
  switch (method) {
    case 'sharedFiles.list': {
      const path = (params['path'] as string | undefined) ?? ROOT;
      return {
        projectId: ID,
        root: ROOT,
        path,
        entries: folders.get(path) ?? [],
        truncated: false,
      };
    }
    case 'sharedFiles.delete': {
      const paths = params['paths'] as string[];
      folders.set(
        ROOT,
        (folders.get(ROOT) ?? []).filter((e) => !paths.includes(e.path)),
      );
      return { token: TOKEN };
    }
    case 'projectFiles.linkInPage':
      return { pageId: params['pageId'] };
    case 'sharedFiles.rename':
      return { path: `${ROOT}/${params['name'] as string}` };
    case 'sharedFiles.copyIn':
      return { paths: [`${ROOT}/dropped.pdf`] };
    default:
      return {};
  }
}

function setup(state: SharedFolderState = ready) {
  const shared = fakeShared();
  shared.tell(state);
  const api = {
    call: vi.fn(host),
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => {};
    },
    pathForFile: (file: File) => `/home/t/Downloads/${file.name}`,
    openProjectFile: vi.fn(async () => undefined),
    openFolder: vi.fn(async () => undefined),
    trashSharedFiles: async (token: string) => {
      trashed.push(token);
    },
  } as unknown as SharedListOptions['api'];
  const made: string[] = [];
  const list = createSharedList({
    api,
    follower: shared.follower,
    showNotice: (text, action) => notices.push({ text, action }),
    make: (id) => made.push(id),
    choose: () => {},
    pages: (id) => (id === project.id ? projectPages : []),
    openPage: (id) => opened.push(id),
    onError: (error) => errors.push(error),
  });
  document.body.append(list.element);
  list.show(project);
  return { list, api, made, shared };
}

const names = () =>
  [...document.querySelectorAll('.shared-row .shared-name')].map(
    (e) => e.textContent,
  );
const methods = () => calls.map((call) => call.method);
const key = (target: Element, k: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }),
  );
const focused = () => document.activeElement as HTMLElement;

describe('the shared files list', () => {
  it('watches while closed, then lists the folder and marks it seen once opened', async () => {
    const { list } = setup();
    expect(document.querySelector('.shared-toggle')?.textContent).toBe(
      'Shared files3 files, 1 new',
    );
    expect(methods()).toEqual(['sharedFiles.watch']);
    list.open();
    await vi.waitFor(() =>
      expect(names()).toEqual(['shots', 'notes.md', 'report.pdf']),
    );
    expect(methods()).toEqual([
      'sharedFiles.watch',
      'sharedFiles.list',
      'sharedFiles.seen',
    ]);
    expect(
      document.querySelector('.shared-new')?.closest('li')?.dataset.path,
    ).toBe(`${ROOT}/report.pdf`);
    expect(localStorage.getItem('sharedFiles.open')).toBe('true');
    // The keys land on the first row.
    await vi.waitFor(() =>
      expect(focused().dataset.path).toBe(`${ROOT}/shots`),
    );
  });

  it('goes into a folder with Enter and back up with Backspace', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() =>
      expect(focused().dataset.path).toBe(`${ROOT}/shots`),
    );
    key(focused(), 'Enter');
    await vi.waitFor(() => expect(names()).toEqual(['one.png']));
    expect(document.querySelector('.shared-here')?.textContent).toBe('shots');
    key(focused(), 'Backspace');
    await vi.waitFor(() =>
      expect(names()).toEqual(['shots', 'notes.md', 'report.pdf']),
    );
    expect(focused().dataset.path).toBe(`${ROOT}/shots`);
  });

  it('opens a file in its app, and shows it in its folder with Shift+Enter', async () => {
    const { list, api } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    key(focused(), 'ArrowDown');
    key(focused(), 'Enter');
    key(focused(), 'Enter', { shiftKey: true });
    expect(api.openProjectFile).toHaveBeenNthCalledWith(1, {
      path: `${ROOT}/notes.md`,
      show: false,
    });
    expect(api.openProjectFile).toHaveBeenNthCalledWith(2, {
      path: `${ROOT}/notes.md`,
      show: true,
    });
  });

  it('deletes the picked rows with Undo, and sends them to the trash once Undo is over', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    key(focused(), 'ArrowDown');
    key(focused(), 'ArrowDown', { shiftKey: true });
    key(focused(), 'Delete');
    await vi.waitFor(() => expect(names()).toEqual(['shots']));
    expect(
      calls.find((c) => c.method === 'sharedFiles.delete')?.params['paths'],
    ).toEqual([`${ROOT}/notes.md`, `${ROOT}/report.pdf`]);
    expect(notices.at(-1)?.text).toBe('Moved 2 items to the trash.');
    notices.at(-1)?.action?.expire?.();
    expect(trashed).toEqual([TOKEN]);
    notices.at(-1)?.action?.run();
    await vi.waitFor(() =>
      expect(methods()).toContain('sharedFiles.undoDelete'),
    );
  });

  it('links the picked file in a page, then opens the page', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    const link = document.querySelector<HTMLButtonElement>(
      '[data-focus-key="link:shared"]',
    )!;
    // A folder can't be linked.
    expect(link.disabled).toBe(true);
    key(focused(), 'ArrowDown');
    expect(link.disabled).toBe(false);
    link.click();
    const panel = document.querySelector<HTMLElement>('.file-link-panel')!;
    expect(panel.querySelector('.file-link-title')?.textContent).toBe(
      'Link notes.md in…',
    );
    expect(document.activeElement).toBe(panel.querySelector('input'));
    [...panel.querySelectorAll('button')]
      .find((b) => b.textContent === 'Design notes')!
      .click();
    await vi.waitFor(() => expect(opened).toEqual([PAGE_ID]));
    expect(calls.at(-1)).toEqual({
      method: 'projectFiles.linkInPage',
      params: { projectId: ID, path: `${ROOT}/notes.md`, pageId: PAGE_ID },
    });
    expect(document.querySelector('.file-link-panel')).toBeNull();
  });

  it('closes Link in page with Esc, putting the keys back on its button', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    key(focused(), 'ArrowDown');
    document
      .querySelector<HTMLButtonElement>('[data-focus-key="link:shared"]')!
      .click();
    key(focused(), 'Escape');
    expect(document.querySelector('.file-link-panel')).toBeNull();
    expect(focused().dataset.focusKey).toBe('link:shared');
  });

  it('renames the row under the keys with F2', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    key(focused(), 'ArrowDown');
    key(focused(), 'F2');
    const field = document.querySelector<HTMLInputElement>('.shared-rename')!;
    expect(field.value).toBe('notes.md');
    field.value = 'a/b';
    key(field, 'Enter');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    field.value = 'ideas.md';
    key(field, 'Enter');
    await vi.waitFor(() =>
      expect(
        calls.find((c) => c.method === 'sharedFiles.rename')?.params,
      ).toEqual({
        projectId: ID,
        path: `${ROOT}/notes.md`,
        name: 'ideas.md',
      }),
    );
  });

  it('copies files dropped on it into the folder shown', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    const drop = new Event('drop', {
      bubbles: true,
      cancelable: true,
    }) as DragEvent;
    const file = new File(['x'], 'scan.pdf');
    Object.defineProperty(drop, 'dataTransfer', {
      value: { types: ['Files'], files: [file] },
    });
    document.querySelector('.shared-body')!.dispatchEvent(drop);
    await vi.waitFor(() =>
      expect(
        calls.find((c) => c.method === 'sharedFiles.copyIn')?.params,
      ).toEqual({
        projectId: ID,
        folder: ROOT,
        paths: ['/home/t/Downloads/scan.pdf'],
      }),
    );
  });

  it('reads the folder again when the host says it changed, and shows a failed copy', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    folders.get(ROOT)?.push(entry(`${ROOT}/zz-from-agent.md`));
    for (const listener of listeners)
      listener({
        type: 'event',
        event: 'sharedFiles.changed',
        data: { projectId: ID, error: 'Could not copy every file: disk full' },
      });
    await vi.waitFor(() => expect(names()).toContain('zz-from-agent.md'));
    expect(String(errors[0])).toContain('disk full');
  });

  it('keeps the keys and an open name field when the host says the folder changed', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    key(focused(), 'ArrowDown');
    const row = focused();
    const changed = () => {
      for (const listener of listeners)
        listener({
          type: 'event',
          event: 'sharedFiles.changed',
          data: { projectId: ID },
        });
    };
    changed();
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.method === 'sharedFiles.list')).toHaveLength(
        2,
      ),
    );
    expect(focused()).toBe(row);
    key(row, 'F2');
    const field = document.querySelector<HTMLInputElement>('.shared-rename')!;
    folders.get(ROOT)?.push(entry(`${ROOT}/zz-from-agent.md`));
    changed();
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.method === 'sharedFiles.list')).toHaveLength(
        3,
      ),
    );
    expect(field.isConnected).toBe(true);
    expect(focused()).toBe(field);
    // The waiting listing shows once the name is kept or put back.
    key(field, 'Escape');
    await vi.waitFor(() => expect(names()).toContain('zz-from-agent.md'));
    expect(focused().dataset.path).toBe(`${ROOT}/notes.md`);
  });

  it('asks the host to watch again after a reconnect, and lets go when the window goes', async () => {
    const { list } = setup();
    list.open();
    await vi.waitFor(() => expect(names()).toHaveLength(3));
    calls = [];
    await list.refresh();
    expect(calls.map((c) => [c.method, c.params['on']])).toContainEqual([
      'sharedFiles.watch',
      true,
    ]);
    calls = [];
    window.dispatchEvent(new Event('pagehide'));
    // Lists of earlier tests hear it too, in this one window.
    expect(calls.map((c) => [c.method, c.params['on']])).toContainEqual([
      'sharedFiles.watch',
      false,
    ]);
  });

  it('offers to make a shared folder when the project has none', () => {
    const { list, made } = setup({ projectId: ID, state: 'none' });
    list.open();
    const make = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'Make a shared folder',
    );
    make?.click();
    expect(made).toEqual([ID]);
    expect(methods()).toEqual([]);
  });
});
