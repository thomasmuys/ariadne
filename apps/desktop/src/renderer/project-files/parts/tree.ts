import {
  MAX_FOLDER_ENTRIES,
  type FolderEntry,
  type Project,
  type ProjectFolder,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { fileRow, hintItem, placeItems, type FileActions } from './rows.ts';

export interface FileTreeOptions {
  api: Pick<AriadneBridge, 'call' | 'openFolder'>;
  actions: FileActions;
  onError(error: unknown): void;
}

export interface FileTree {
  readonly element: HTMLElement;
  /**
   * Shows the project's folders. With `reload`, reads every open folder
   * again; without, only a project or folders that changed are read.
   */
  show(project: Project, reload: boolean): void;
  /** Drops answers still on their way. */
  hide(): void;
}

/** A folder in the tree, open or closed, and the rows inside it. */
interface FolderNode {
  path: string;
  item: HTMLLIElement;
  toggle: HTMLButtonElement;
  list: HTMLUListElement;
  open: boolean;
  loaded: boolean;
  /** Only the newest listing of this folder is drawn. */
  sequence: number;
  /** What it holds, by kind and path, kept so open folders stay open. */
  children: Map<string, { item: HTMLLIElement; folder?: FolderNode }>;
}

function folderNode(path: string, name: string): FolderNode {
  const toggle = button('', () => {}, { className: 'file-item file-folder' });
  toggle.dataset.focusKey = `folder:${path}`;
  toggle.setAttribute('aria-expanded', 'false');
  toggle.append(el('span', { className: 'file-name', textContent: name }));
  const list = el('ul', { className: 'file-list' });
  list.hidden = true;
  const row = el('div', { className: 'file-row' }, toggle);
  return {
    path,
    item: el('li', { className: 'file-node' }, row, list),
    toggle,
    list,
    open: false,
    loaded: false,
    sequence: 0,
    children: new Map(),
  };
}

/** A linked folder as drawn: a root is drawn again once it goes missing or comes back. */
const rootKey = (folder: ProjectFolder) =>
  `${folder.missing ? 'missing' : 'here'}:${folder.path}`;

/** The hints after a folder's rows: why it looks empty or short. */
function folderHints(entries: number, truncated: boolean): HTMLLIElement[] {
  if (entries === 0) return [hintItem('Empty folder.')];
  if (!truncated) return [];
  const most = MAX_FOLDER_ENTRIES.toLocaleString();
  return [hintItem(`Only the first ${most} are shown.`)];
}

/**
 * Makes a folder node a linked folder's root: its full path, Show in file
 * manager, and a badge while the folder is not on this computer.
 */
function rootRow(
  node: FolderNode,
  folder: ProjectFolder,
  { api, onError }: Pick<FileTreeOptions, 'api' | 'onError'>,
): FolderNode {
  node.toggle.classList.add('folder-path');
  const show = button(
    'Show in file manager',
    () => void api.openFolder(folder.path).catch(onError),
    { className: 'quiet small' },
  );
  show.dataset.focusKey = `open-folder:${folder.path}`;
  show.setAttribute('aria-label', `Show ${folder.path} in the file manager`);
  const row = node.toggle.parentElement!;
  if (folder.missing) {
    node.toggle.disabled = true;
    row.append(
      el('span', {
        className: 'badge',
        textContent: 'Not found',
        title: 'This folder is not on this computer right now.',
      }),
    );
  }
  row.append(el('span', { className: 'file-actions' }, show));
  return node;
}

/**
 * A project's linked folders as a tree that reads each folder only when it
 * opens. Rows that stay keep their place when a folder is read again, so
 * the focus and open folders survive a refresh.
 */
export function createFileTree({
  api,
  actions,
  onError,
}: FileTreeOptions): FileTree {
  const element = el('ul', { className: 'file-list file-roots' });
  element.setAttribute('aria-label', 'Linked folders');
  let projectId = '';
  let drawn = '';
  /** The linked folders drawn, by `rootKey`. */
  let roots = new Map<string, FolderNode>();
  /** Bumped on hide and on another project: older answers are dropped. */
  let generation = 0;

  function setOpen(node: FolderNode, open: boolean): void {
    node.open = open;
    node.toggle.setAttribute('aria-expanded', String(open));
    node.list.hidden = !open;
    if (open) load(node);
  }

  function makeFolder(path: string, name: string): FolderNode {
    const node = folderNode(path, name);
    node.toggle.addEventListener('click', () => setOpen(node, !node.open));
    return node;
  }

  function childOf(node: FolderNode, entry: FolderEntry) {
    const key = `${entry.kind}:${entry.path}`;
    let child = node.children.get(key);
    if (!child) {
      const folder =
        entry.kind === 'folder'
          ? makeFolder(entry.path, entry.name)
          : undefined;
      child = folder
        ? { item: folder.item, folder }
        : { item: fileRow(entry, actions) };
      node.children.set(key, child);
    }
    return child;
  }

  function draw(
    node: FolderNode,
    { entries, truncated }: { entries: FolderEntry[]; truncated: boolean },
  ): void {
    const kept = entries.map((entry) => childOf(node, entry));
    const keys = new Set(entries.map((entry) => `${entry.kind}:${entry.path}`));
    for (const key of node.children.keys())
      if (!keys.has(key)) node.children.delete(key);
    placeItems(node.list, [
      ...kept.map((child) => child.item),
      ...folderHints(entries.length, truncated),
    ]);
    node.loaded = true;
    // Folders that stay open are read again too.
    for (const child of kept) if (child.folder?.open) load(child.folder);
  }

  function load(node: FolderNode): void {
    const mine = ++node.sequence;
    const current = generation;
    const stale = () => mine !== node.sequence || current !== generation;
    if (!node.loaded) placeItems(node.list, [hintItem('Loading…')]);
    api.call('projectFiles.list', { projectId, path: node.path }).then(
      (listing) => {
        if (!stale()) draw(node, listing);
      },
      (error: unknown) => {
        if (stale()) return;
        node.loaded = false;
        placeItems(node.list, [hintItem(errorText(error))]);
      },
    );
  }

  const rootOf = (folder: ProjectFolder) =>
    rootRow(makeFolder(folder.path, folder.path), folder, { api, onError });

  return {
    element,
    show(project, reload) {
      const key = JSON.stringify([project.id, project.folders]);
      if (key !== drawn) {
        generation++;
        drawn = key;
        const other = project.id !== projectId;
        projectId = project.id;
        // Folders still linked as before keep their node, open folders and focus.
        const before = other ? new Map<string, FolderNode>() : roots;
        roots = new Map();
        for (const folder of project.folders) {
          let root = before.get(rootKey(folder));
          if (root) {
            if (root.open) load(root);
          } else {
            root = rootOf(folder);
            if (!folder.missing) setOpen(root, true);
          }
          roots.set(rootKey(folder), root);
        }
        placeItems(
          element,
          [...roots.values()].map((root) => root.item),
        );
        return;
      }
      if (!reload) return;
      generation++;
      for (const root of roots.values()) if (root.open) load(root);
    },
    hide() {
      generation++;
    },
  };
}
