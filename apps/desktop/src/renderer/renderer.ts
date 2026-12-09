import type { Page } from '@ariadne/contracts';
import {
  createPageEditor,
  type Editor,
  fromBase64,
  toBase64,
  UpdateBatcher,
} from '@ariadne/editor';

import * as Y from 'yjs';
import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';
import {
  buildTree,
  dropZone,
  keyboardMove,
  moveTarget,
  type MoveTarget,
  type TreeNode,
} from './page-tree.ts';

declare global {
  interface Window {
    ariadne: AriadneBridge;
  }
}

const api = window.ariadne;
const LAST_PAGE_KEY = 'ariadne:last-page';
/** Origin for updates that come from the host, so they are not sent back. */
const FROM_HOST = Symbol('host');

const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const status = $('#host-status');
const tree = $<HTMLUListElement>('#page-tree');
const newPageButton = $<HTMLButtonElement>('#new-page');
const empty = $('#empty');
const pageView = $('#page');
const titleInput = $<HTMLInputElement>('#page-title');
const editorElement = $('#editor');
const saveState = $('#save-state');

let pages: Page[] = [];
let connected = false;
let current:
  | { id: string; doc: Y.Doc; editor: Editor; batcher: UpdateBatcher }
  | undefined;
let renameTimer: ReturnType<typeof setTimeout> | undefined;
let pendingRename: { id: string; title: string } | undefined;

// ── Host connection ────────────────────────────────────────────────────────

function showHostState(state: HostConnectionState): void {
  const { label, tone } = describeHostState(state);
  status.textContent = label;
  status.dataset.tone = tone;
  const wasConnected = connected;
  connected = state.status === 'connected';
  newPageButton.disabled = !connected;
  if (connected && !wasConnected) {
    // First connection, or back after a host restart: refresh and retry saves.
    void refresh();
    void saveNow();
  }
}

api.onHostState(showHostState);
void api.getHostState().then(showHostState);

// ── Page tree ──────────────────────────────────────────────────────────────

/** Server pages, with a title the user is still typing kept over the stored one. */
function withLocalTitle(page: Page): Page {
  return pendingRename?.id === page.id
    ? { ...page, title: pendingRename.title }
    : page;
}

async function refresh(): Promise<void> {
  pages = (await api.call('pages.list')).map(withLocalTitle);
  renderTree();
  if (!current) {
    const last = localStorage.getItem(LAST_PAGE_KEY);
    const first = buildTree(pages)[0]?.page.id;
    const id = pages.some((p) => p.id === last) ? last : first;
    if (id) await openPage(id);
  } else if (!pages.some((p) => p.id === current?.id)) {
    closePage();
  }
  empty.hidden = pages.length > 0;
}

function renderTree(): void {
  const focused =
    document.activeElement?.closest<HTMLElement>('[data-id]')?.dataset.id;
  tree.replaceChildren(...buildTree(pages).map(renderNode));
  if (focused) {
    tree.querySelector<HTMLElement>(`[data-id="${focused}"] > .row`)?.focus();
  }
}

function renderNode(node: TreeNode): HTMLLIElement {
  const item = document.createElement('li');
  item.dataset.id = node.page.id;
  item.setAttribute('role', 'treeitem');

  const row = document.createElement('div');
  row.className = 'row';
  row.tabIndex = 0;
  row.draggable = true;
  row.classList.toggle('selected', node.page.id === current?.id);
  row.setAttribute('aria-selected', String(node.page.id === current?.id));

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = node.page.title || 'Untitled';
  row.append(label);

  const add = iconButton(
    '+',
    'Add a page inside',
    () => void createPage(node.page.id),
  );
  const remove = iconButton(
    '×',
    'Delete page',
    () => void deletePage(remove, node),
  );
  row.append(add, remove);

  row.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button')) return;
    void openPage(node.page.id);
  });
  row.addEventListener(
    'keydown',
    (event) => void onRowKey(event, node.page.id),
  );
  wireDrag(row, node.page.id);

  item.append(row);
  if (node.children.length > 0) {
    const group = document.createElement('ul');
    group.setAttribute('role', 'group');
    group.append(...node.children.map(renderNode));
    item.append(group);
  }
  return item;
}

function iconButton(text: string, label: string, onClick: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon';
  button.textContent = text;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

async function onRowKey(event: KeyboardEvent, id: string): Promise<void> {
  if (event.key === 'Enter') {
    event.preventDefault();
    await openPage(id);
    return;
  }
  if (!event.altKey) return;
  const direction = (
    {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowRight: 'in',
      ArrowLeft: 'out',
    } as const
  )[event.key as 'ArrowUp'];
  if (!direction) return;
  event.preventDefault();
  const target = keyboardMove(pages, id, direction);
  if (target) await movePage(id, target);
}

let dragged: string | undefined;

function wireDrag(row: HTMLElement, id: string): void {
  row.addEventListener('dragstart', (event) => {
    dragged = id;
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  });
  row.addEventListener('dragend', () => {
    dragged = undefined;
    clearDropMarks();
  });
  row.addEventListener('dragover', (event) => {
    if (!dragged) return;
    const zone = zoneOf(event, row);
    if (!moveTarget(pages, dragged, id, zone)) return;
    event.preventDefault();
    clearDropMarks();
    row.dataset.drop = zone;
  });
  row.addEventListener('dragleave', () => delete row.dataset.drop);
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    const source = dragged;
    clearDropMarks();
    if (!source) return;
    const target = moveTarget(pages, source, id, zoneOf(event, row));
    if (target) void movePage(source, target);
  });
}

function zoneOf(event: DragEvent, row: HTMLElement) {
  const box = row.getBoundingClientRect();
  return dropZone((event.clientY - box.top) / box.height);
}

function clearDropMarks(): void {
  for (const row of tree.querySelectorAll<HTMLElement>('[data-drop]')) {
    delete row.dataset.drop;
  }
}

async function createPage(parentId: string | null): Promise<void> {
  const page = await api.call('pages.create', { parentId });
  pages.push(page);
  renderTree();
  empty.hidden = true;
  await openPage(page.id);
  titleInput.focus();
}

async function movePage(id: string, target: MoveTarget): Promise<void> {
  const changed = await api.call('pages.move', { id, ...target });
  const byId = new Map(changed.map((p) => [p.id, withLocalTitle(p)]));
  pages = pages.map((p) => byId.get(p.id) ?? p);
  renderTree();
}

/** First click arms the button, a second click within 3 s deletes. */
async function deletePage(button: HTMLButtonElement, node: TreeNode) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = 'Delete?';
    setTimeout(() => {
      button.dataset.armed = 'false';
      button.textContent = '×';
    }, 3000);
    return;
  }
  const { deleted } = await api.call('pages.delete', { id: node.page.id });
  if (current && deleted.includes(current.id)) closePage(false);
  await refresh();
}

// ── Editor ─────────────────────────────────────────────────────────────────

async function openPage(id: string): Promise<void> {
  if (current?.id === id) return;
  await saveNow();
  closePage();

  const { state } = await api.call('pages.load', { id });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(state), FROM_HOST);
  const batcher = new UpdateBatcher(
    doc,
    async (update) => {
      showSave('saving');
      await api.call('pages.update', { id, update: toBase64(update) });
      if (!batcher.dirty) showSave('saved');
    },
    { remoteOrigin: FROM_HOST },
  );
  doc.on('update', (_u: Uint8Array, origin: unknown) => {
    if (origin !== FROM_HOST) showSave('pending');
  });
  const editor = createPageEditor({ element: editorElement, doc });
  current = { id, doc, editor, batcher };

  const page = pages.find((p) => p.id === id);
  titleInput.value = page?.title ?? '';
  pageView.hidden = false;
  localStorage.setItem(LAST_PAGE_KEY, id);
  showSave('saved');
  renderTree();
}

function closePage(keepEdits = true): void {
  if (!current) return;
  if (keepEdits) void saveNow();
  current.batcher.destroy();
  current.editor.destroy();
  current.doc.destroy();
  current = undefined;
  editorElement.replaceChildren();
  pageView.hidden = true;
}

/** Sends pending text edits and a pending rename now. */
async function saveNow(): Promise<void> {
  clearTimeout(renameTimer);
  const rename = pendingRename;
  pendingRename = undefined;
  const work: Promise<unknown>[] = [];
  if (rename) {
    work.push(
      api.call('pages.rename', rename).catch((error: unknown) => {
        pendingRename ??= rename;
        throw error;
      }),
    );
  }
  if (current) work.push(current.batcher.flush());
  try {
    await Promise.all(work);
  } catch {
    showSave('failed');
  }
}

titleInput.addEventListener('input', () => {
  if (!current) return;
  const title = titleInput.value;
  const page = pages.find((p) => p.id === current?.id);
  if (page) page.title = title;
  pendingRename = { id: current.id, title };
  showSave('pending');
  renderTree();
  titleInput.focus();
  clearTimeout(renameTimer);
  renameTimer = setTimeout(() => {
    void saveNow().then(() => {
      if (!pendingRename && !current?.batcher.dirty) showSave('saved');
    });
  }, 400);
});
titleInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    current?.editor.commands.focus('start');
  }
});

function showSave(state: 'saved' | 'pending' | 'saving' | 'failed'): void {
  saveState.dataset.state = state;
  saveState.textContent = {
    saved: 'Saved',
    pending: 'Editing…',
    saving: 'Saving…',
    failed: 'Not saved yet, will retry',
  }[state];
}

newPageButton.addEventListener('click', () => void createPage(null));
api.onFlushRequest(saveNow);
