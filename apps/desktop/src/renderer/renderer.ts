import {
  fileUrl,
  type DailyNote,
  type Page,
  type PageRef,
  type Project,
  type Task,
} from '@ariadne/contracts';
import {
  AI_EDIT_ORIGIN,
  applyAiUpdate,
  createPageEditor,
  dismissLinkMenu,
  dismissSlashMenu,
  dismissTaskMenu,
  findLinkQuery,
  findTaskQuery,
  followRange,
  fromBase64,
  insertPageLink,
  insertTaskMention,
  refreshPageLinks,
  refreshTaskMentions,
  replaceSelectionWithTask,
  runSlashCommand,
  selectedTitle,
  slashCommands,
  toBase64,
  UpdateBatcher,
  type Editor,
  type LinkQuery,
  type SuggestQuery,
  type TaskChipInfo,
} from '@ariadne/editor';
import * as Y from 'yjs';
import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { describeHostState } from './describe-state.ts';
import { prepareImage } from './images.ts';
import { createAiPanel } from './ai-panel.ts';
import { createCommentsPanel } from './comments-panel.ts';
import {
  createDailyPanel,
  dailyTitle,
  firstEmptyLine,
  localDay,
} from './daily-note.ts';
import { createEmbedPrompt } from './embed-prompt.ts';
import { createHistoryView } from './history-view.ts';
import { createLinkMenu, type LinkChoice } from './link-menu.ts';
import {
  createPalette,
  pageHit,
  recentPages,
  withTaskHits,
} from './palette.ts';
import { createShortcuts } from './shortcuts.ts';
import { createSlashMenu } from './slash-menu.ts';
import { createTaskMenu, type TaskChoice } from './task-menu.ts';
import { createProjectsView } from './projects-view.ts';
import { createProjectHome } from './project-home.ts';
import { createTasksView } from './tasks-view.ts';
import { createUpdatePanel } from './update-panel.ts';
import { createCapturePanel, windowPlatform } from './capture-panel.ts';
import {
  createTemplateMenu,
  templateChoices,
  type TemplateChoice,
} from './template-menu.ts';
import {
  buildTree,
  dropZone,
  keyboardMove,
  moveTarget,
  pagesOf,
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
const PROJECT_KEY = 'ariadne:project';
/** Origin for updates that come from the host, so they are not sent back. */
const FROM_HOST = Symbol('host');

const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const status = $('#host-status');
const tree = $<HTMLUListElement>('#page-tree');
const newPageButton = $<HTMLButtonElement>('#new-page');
const templateButton = $<HTMLButtonElement>('#new-from-template');
const pageTemplateToggle = $<HTMLButtonElement>('#page-template');
const empty = $('#empty');
const notice = $('#notice');
const pageView = $('#page');
const titleInput = $<HTMLInputElement>('#page-title');
const editorElement = $('#editor');
const saveState = $('#save-state');
const searchButton = $<HTMLButtonElement>('#open-search');
const aiButton = $<HTMLButtonElement>('#open-ai');
const tasksButton = $<HTMLButtonElement>('#open-tasks');
const todayButton = $<HTMLButtonElement>('#open-today');
const mainArea = $('main');
const backlinksSection = $('#backlinks');
const backlinksList = $<HTMLUListElement>('#backlinks ul');
const makeTaskButton = $<HTMLButtonElement>('#make-task');
const historyButton = $<HTMLButtonElement>('#open-history');
const projectSwitch = $<HTMLSelectElement>('#project-switch');
const projectsButton = $<HTMLButtonElement>('#open-projects');
const homeButton = $<HTMLButtonElement>('#open-home');
const pageProject = $<HTMLSelectElement>('#page-project');
const pageProjectNote = $('#page-project-note');
const commentsButton = $<HTMLButtonElement>('#open-comments');
const addCommentButton = $<HTMLButtonElement>('#add-comment');

/** An open page's document and the batcher that saves it. */
interface Session {
  id: string;
  doc: Y.Doc;
  batcher: UpdateBatcher;
}

let pages: Page[] = [];
let projects: Project[] = [];
/** The project the sidebar and tasks show, or undefined for all of them. */
let selectedProject: string | undefined =
  localStorage.getItem(PROJECT_KEY) ?? undefined;
let connected = false;
let current: (Session & { editor: Editor }) | undefined;
/** Pages closed with edits the host has not confirmed yet; retried on save. */
const unsaved = new Set<Session>();
/** Titles typed but not yet stored, by page id. */
const pendingRenames = new Map<string, string>();
let renameTimer: ReturnType<typeof setTimeout> | undefined;
/** Increases with every open, so a slower earlier open gives way. */
let openSequence = 0;
let focusedId: string | undefined;
/** The page being loaded, and changes to it from elsewhere that arrived meanwhile. */
let loading: { id: string; updates: Uint8Array[] } | undefined;
let everConnected = false;
/** Opens in progress; while one runs, a refresh must not pick a page itself. */
let opening = 0;

// ── Host connection ────────────────────────────────────────────────────────

function showHostState(state: HostConnectionState): void {
  const { label, tone } = describeHostState(state);
  status.textContent = label;
  status.dataset.tone = tone;
  const wasConnected = connected;
  connected = state.status === 'connected';
  newPageButton.disabled = !connected;
  templateButton.disabled = !connected;
  pageTemplateToggle.disabled = !connected || templateToggleBusy;
  if (!connected) templateMenu.close();
  searchButton.disabled = !connected;
  aiButton.disabled = !connected;
  tasksButton.disabled = !connected;
  todayButton.disabled = !connected;
  historyButton.disabled = !connected;
  projectSwitch.disabled = !connected;
  projectsButton.disabled = !connected;
  homeButton.disabled = !homeEnabled();
  pageProject.disabled = !connected || pageProjectBusy;
  commentsButton.disabled = !connected;
  if (!connected) palette.hide();
  if (connected && !wasConnected) {
    // First connection, or back after a host restart: retry saves, refresh.
    const reconnected = everConnected;
    everConnected = true;
    // Tasks load alongside the pages, so the first page's chips show them.
    const tasksLoaded = loadTasks();
    void Promise.all([
      saveAll()
        // Which pages show depends on the projects there are.
        .then(() => loadProjects().catch(showError))
        .then(() => Promise.all([refresh(), shortcuts.refresh()])),
      tasksLoaded,
    ])
      .then(() =>
        reconnected ? Promise.all([catchUp(), tasksView.catchUp()]) : undefined,
      )
      .then(() => (tasksView.visible ? tasksView.refresh() : undefined))
      .catch(showError);
  }
}

// ── Changes made elsewhere ─────────────────────────────────────────────────

/** Tells the host which pages this window holds, so it sends their changes. */
function updateWatch(): void {
  const ids = new Set<string>();
  if (loading) ids.add(loading.id);
  if (current) ids.add(current.id);
  for (const session of unsaved) ids.add(session.id);
  api.watchPages([...ids]);
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let tasksTimer: ReturnType<typeof setTimeout> | undefined;
let projectsTimer: ReturnType<typeof setTimeout> | undefined;

api.onHostEvent((event) => {
  if (event.event === 'projects.changed') {
    clearTimeout(projectsTimer);
    projectsTimer = setTimeout(() => {
      if (connected) run(loadProjects());
    }, 100);
    return;
  }
  if (event.event === 'tasks.changed') {
    // Task chips show each task's current title and status.
    clearTimeout(tasksTimer);
    tasksTimer = setTimeout(() => {
      if (connected) run(loadTasks());
    }, 100);
    return;
  }
  if (event.event === 'comments.changed') {
    commentsPanel.refresh(event.data.pageId);
    return;
  }
  if (event.event === 'backlinks.changed') {
    if (current && event.data.ids.includes(current.id)) run(loadBacklinks());
    return;
  }
  if (event.event === 'pages.changed') {
    // A burst of moves or renames needs only one list.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (connected) run(refresh());
    }, 100);
    return;
  }
  if (event.event !== 'page.updated') return;
  const { id, update } = event.data;
  const bytes = fromBase64(update);
  const session =
    current?.id === id ? current : [...unsaved].find((s) => s.id === id);
  if (session) {
    // The open editor can undo what the AI did; other changes stay out.
    if (event.data.by === 'ai' && current && session === current) {
      applyAiUpdate(current.editor, session.doc, bytes);
    } else {
      Y.applyUpdate(session.doc, bytes, FROM_HOST);
    }
  } else if (loading?.id === id) {
    loading.updates.push(bytes);
  }
});

/** After a reconnect, merges in what changed on the host while away. */
async function catchUp(): Promise<void> {
  const session = current;
  if (!session) return;
  commentsPanel.refresh(session.id);
  const { state } = await api.call('pages.load', { id: session.id });
  // Yjs merges: anything already here is skipped.
  if (!session.doc.isDestroyed) {
    Y.applyUpdate(session.doc, fromBase64(state), FROM_HOST);
  }
}

api.onHostState(showHostState);
void api.getHostState().then(showHostState);
createUpdatePanel($('#update'), api);
createCapturePanel({
  button: $<HTMLButtonElement>('#open-capture'),
  root: $('#capture-shortcut'),
  api,
  platform: windowPlatform(navigator.userAgent),
});

function showError(error: unknown): void {
  showNotice(error instanceof Error ? error.message : 'Something went wrong.');
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

function showNotice(text: string): void {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.hidden = true), 6000);
}

// ── Page tree ──────────────────────────────────────────────────────────────

/** Server pages, with titles the user is still typing kept over the stored ones. */
function withLocalTitle(page: Page): Page {
  const title = pendingRenames.get(page.id);
  return title === undefined ? page : { ...page, title };
}

/** Counts daily note lists asked for and applied, newest wins. */
let dailyRequests = 0;
let dailyApplied = 0;

/** Counts renames the host has confirmed, to spot lists fetched before one. */
let renameCount = 0;

async function refresh(): Promise<void> {
  let listed: Page[];
  let before: number;
  do {
    before = renameCount;
    listed = await api.call('pages.list');
    // A rename landed while the list was on its way: it may be stale.
  } while (before !== renameCount);
  pages = listed.map(withLocalTitle);
  const dailySequence = ++dailyRequests;
  const notes = await api.call('daily.list');
  // An older list that lands after a newer one must not replace it.
  if (dailySequence > dailyApplied) {
    dailyApplied = dailySequence;
    dailyNotes = notes;
  }
  renderTree();
  renderDaily();
  // Deletes and renames made in this window raise no event here.
  shortcuts.changed();
  // Renamed elsewhere: show the new title unless one is being typed here.
  const shown = pages.find((p) => p.id === current?.id);
  if (shown && titleInput.value !== shown.title) {
    titleInput.value = shown.title;
  }
  if (!current && opening === 0) {
    await openFirstShown();
  } else if (!pages.some((p) => p.id === current?.id)) {
    // Deleted elsewhere: there is nothing left to save its edits to.
    await closePage(false);
  }
  for (const session of unsaved) {
    if (!pages.some((p) => p.id === session.id)) dropSession(session);
  }
  for (const id of pendingRenames.keys()) {
    if (!pages.some((p) => p.id === id)) pendingRenames.delete(id);
  }
  showEmpty();
  // Pages that link here may have been renamed or deleted.
  if (current) await loadBacklinks();
}

/** Visible items in tree order, for arrow-key focus movement. */
function visibleItems(): HTMLLIElement[] {
  return [...tree.querySelectorAll<HTMLLIElement>('li[role="treeitem"]')];
}

/** Opens the last page used if the sidebar shows it, else its first page. */
async function openFirstShown(): Promise<void> {
  const shown = pagesOf(pages, selectedProject);
  const last = localStorage.getItem(LAST_PAGE_KEY);
  const first = buildTree(shown, projectOrder())[0]?.page.id;
  const id = shown.some((p) => p.id === last) ? last : first;
  if (id) await openPage(id);
}

/** Says there are no pages, or none in the project shown. */
function showEmpty(): void {
  const shown = pagesOf(pages, selectedProject);
  empty.hidden = shown.length > 0 || current !== undefined;
  const project = projects.find((p) => p.id === selectedProject);
  empty.textContent = project
    ? `No pages in ${project.name} yet. Choose “New page” to start.`
    : 'No pages yet. Choose “New page” to start.';
}

const projectOrder = () => projects.map((project) => project.id);

function renderTree(): void {
  const hadFocus = tree.contains(document.activeElement);
  tree.replaceChildren(
    ...buildTree(pagesOf(pages, selectedProject), projectOrder()).map(
      renderNode,
    ),
  );
  // One tab stop for the whole tree (roving tabindex).
  const items = visibleItems();
  const target =
    items.find((item) => item.dataset.id === focusedId) ??
    items.find((item) => item.dataset.id === current?.id) ??
    items[0];
  if (target) {
    target.tabIndex = 0;
    if (hadFocus) target.focus();
  }
  // Titles may have changed: link chips show the current ones.
  titles = new Map(pages.map((page) => [page.id, page.title]));
  if (current) refreshPageLinks(current.editor);
  showTemplateToggle();
  renderPageProject();
  projectHome.render();
}

function renderNode(node: TreeNode): HTMLLIElement {
  const item = document.createElement('li');
  const id = node.page.id;
  item.dataset.id = id;
  item.setAttribute('role', 'treeitem');
  item.tabIndex = -1;
  item.setAttribute('aria-selected', String(id === current?.id));
  if (node.children.length > 0) item.setAttribute('aria-expanded', 'true');

  const row = document.createElement('div');
  row.className = 'row';
  row.draggable = true;
  row.classList.toggle('selected', id === current?.id);

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = node.page.title || 'Untitled';
  row.append(label);
  if (node.page.isTemplate) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'Template';
    row.append(badge);
  }
  // With every project shown, a top-level page says which one it is in.
  const project =
    selectedProject === undefined && node.page.parentId === null
      ? projects.find((p) => p.id === node.page.projectId)
      : undefined;
  if (project) {
    const badge = document.createElement('span');
    badge.className = 'badge project-badge';
    badge.textContent = project.icon || project.name;
    badge.title = project.name;
    row.append(badge);
  }

  const add = iconButton('+', 'Add a page inside', () => run(createPage(id)));
  const remove = iconButton('×', 'Delete page', () =>
    run(deletePage(remove, id)),
  );
  row.append(add, remove);

  row.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button')) return;
    focusedId = id;
    showPages(id);
    run(openPage(id));
  });
  item.addEventListener('focus', () => (focusedId = id));
  item.addEventListener('keydown', (event) => {
    if (event.target !== item) return;
    run(onItemKey(event, id, remove));
  });
  wireDrag(row, id);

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
  // Reached with the keyboard through the tree item's own keys instead.
  button.tabIndex = -1;
  button.textContent = text;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

function run(work: Promise<unknown>): void {
  work.catch(showError);
}

const MOVE_KEYS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'in',
  ArrowLeft: 'out',
} as const;

async function onItemKey(
  event: KeyboardEvent,
  id: string,
  remove: HTMLButtonElement,
): Promise<void> {
  const items = visibleItems();
  const at = items.findIndex((item) => item.dataset.id === id);
  const focusItem = (item: HTMLLIElement | undefined) => {
    if (!item) return;
    event.preventDefault();
    for (const other of items) other.tabIndex = -1;
    item.tabIndex = 0;
    item.focus();
  };

  if (event.altKey && event.key in MOVE_KEYS) {
    event.preventDefault();
    const target = keyboardMove(
      pages,
      id,
      MOVE_KEYS[event.key as keyof typeof MOVE_KEYS],
    );
    if (target) await movePage(id, target);
    return;
  }
  switch (event.key) {
    case 'ArrowDown':
      return focusItem(items[at + 1]);
    case 'ArrowUp':
      return focusItem(items[at - 1]);
    case 'Home':
      return focusItem(items[0]);
    case 'End':
      return focusItem(items.at(-1));
    case 'Enter':
      event.preventDefault();
      showPages(id);
      return openPage(id);
    case 'Delete':
      event.preventDefault();
      return deletePage(remove, id);
    case 'Insert':
    case '+':
      event.preventDefault();
      return createPage(id);
  }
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
    if (target) run(movePage(source, target));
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
  const page = await api.call('pages.create', {
    parentId,
    projectId: selectedProject ?? null,
  });
  pages.push(page);
  focusedId = page.id;
  renderTree();
  empty.hidden = true;
  showPages(page.id);
  await openPage(page.id);
  titleInput.focus();
}

/** Creates a page from a template at the top level and opens it. */
async function createFromTemplate(choice: TemplateChoice): Promise<void> {
  if (!choice.template) return createPage(null);
  // The host copies what it has stored: send the template's last edits first.
  if (choice.template.kind === 'page' && !(await saveAll())) {
    throw new Error('Could not save the template; try again in a moment.');
  }
  const { page } = await api.call('pages.createFromTemplate', {
    template: choice.template,
    projectId: selectedProject ?? null,
  });
  // The host's own change event may have listed it already.
  if (!pages.some((p) => p.id === page.id)) pages.push(page);
  focusedId = page.id;
  renderTree();
  empty.hidden = true;
  showPages(page.id);
  await openPage(page.id);
  // The title is the template's: selected, so typing replaces it.
  titleInput.focus();
  titleInput.select();
}

/** Shows whether the open page is a template. */
function showTemplateToggle(): void {
  const page = current && pages.find((p) => p.id === current?.id);
  pageTemplateToggle.setAttribute(
    'aria-pressed',
    String(page?.isTemplate === true),
  );
}

let templateToggleBusy = false;

async function toggleTemplate(): Promise<void> {
  const page = current && pages.find((p) => p.id === current?.id);
  if (!page || templateToggleBusy) return;
  // One change at a time, so a double click can't send the same flip twice.
  templateToggleBusy = true;
  pageTemplateToggle.disabled = true;
  let updated: Page;
  try {
    updated = await api.call('pages.setTemplate', {
      id: page.id,
      isTemplate: !page.isTemplate,
    });
  } finally {
    templateToggleBusy = false;
    pageTemplateToggle.disabled = !connected;
  }
  // Keep a title typed meanwhile; only the flag changed.
  pages = pages.map((p) =>
    p.id === updated.id ? { ...p, isTemplate: updated.isTemplate } : p,
  );
  renderTree();
  showTemplateToggle();
}

async function movePage(id: string, target: MoveTarget): Promise<void> {
  const changed = await api.call('pages.move', { id, ...target });
  // A move never changes titles, and a rename may have landed meanwhile.
  const byId = new Map(changed.map((p) => [p.id, p]));
  pages = pages.map((p) => {
    const moved = byId.get(p.id);
    return moved ? { ...moved, title: p.title } : p;
  });
  focusedId = id;
  renderTree();
}

/** First press arms the button, a second press within 3 s deletes. */
async function deletePage(button: HTMLButtonElement, id: string) {
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = 'Delete?';
    status.textContent =
      'Press Delete again to delete this page and its subpages.';
    setTimeout(() => {
      button.dataset.armed = 'false';
      button.textContent = '×';
    }, 3000);
    return;
  }
  const { deleted } = await api.call('pages.delete', { id });
  for (const gone of deleted) pendingRenames.delete(gone);
  for (const session of unsaved) {
    if (deleted.includes(session.id)) dropSession(session);
  }
  if (current && deleted.includes(current.id)) await closePage(false);
  await refresh();
}

// ── Editor ─────────────────────────────────────────────────────────────────

async function openPage(id: string): Promise<void> {
  if (current?.id === id) return;
  opening += 1;
  try {
    await openPageNow(id);
  } finally {
    opening -= 1;
  }
}

async function openPageNow(id: string): Promise<void> {
  const sequence = ++openSequence;
  await closePage();
  // Edits the host hasn't taken yet stay in memory: reopen that copy.
  const kept = [...unsaved].find((s) => s.id === id);
  let doc: Y.Doc;
  let batcher: UpdateBatcher;
  if (kept) {
    if (sequence !== openSequence || current) return;
    unsaved.delete(kept);
    ({ doc, batcher } = kept);
  } else {
    const waiting = { id, updates: [] as Uint8Array[] };
    loading = waiting;
    // Watch before loading, so no change falls between the two.
    updateWatch();
    let state: string;
    try {
      ({ state } = await api.call('pages.load', { id }));
    } finally {
      if (loading === waiting) loading = undefined;
    }
    // Another open started while this one waited: let it win.
    if (sequence !== openSequence || current) {
      updateWatch();
      return;
    }
    ({ doc, batcher } = createSession(id, state));
    for (const update of waiting.updates) Y.applyUpdate(doc, update, FROM_HOST);
  }
  const editor = createPageEditor({
    element: editorElement,
    doc,
    uploadImage,
    onImageError: showError,
    previewLink,
    pageTitle,
    openPage: (target) => {
      focusedId = target;
      run(openPage(target));
    },
    linkMenu,
    ...taskChipOptions,
    taskMenu,
    slashMenu,
    chooseImages,
    askEmbedUrl: () => askEmbedUrl(editor),
    openThreads: (ids) => commentsPanel.showThreads(ids),
  });
  watchSelection(editor);
  editor.on('update', () => commentsPanel.passagesChanged());
  current = { id, doc, editor, batcher };
  commentsPanel.setPage(id);
  pageStar.show(id);
  shortcuts.setCurrent({ kind: 'page', id });
  shortcuts.opened({ kind: 'page', id });

  const page = pages.find((p) => p.id === id);
  titleInput.value = page?.title ?? '';
  pageView.hidden = false;
  localStorage.setItem(LAST_PAGE_KEY, id);
  showSave(batcher.dirty ? 'pending' : 'saved');
  renderTree();
  renderDaily();
  updateWatch();
  run(loadBacklinks());
  // A kept copy may have missed changes made elsewhere while it was closed.
  if (kept && connected) run(catchUp());
}

/** Builds a page's document from host state, with autosave wired up. */
function createSession(
  id: string,
  state: string,
): { doc: Y.Doc; batcher: UpdateBatcher } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, fromBase64(state), FROM_HOST);
  const batcher: UpdateBatcher = new UpdateBatcher(
    doc,
    async (update) => {
      if (current?.batcher === batcher) showSave('saving');
      await api.call('pages.update', { id, update: toBase64(update) });
    },
    {
      remoteOrigin: FROM_HOST,
      remoteOrigins: [AI_EDIT_ORIGIN],
      onIdle: () => {
        if (current?.batcher === batcher && !pendingRenames.has(id)) {
          showSave('saved');
        }
      },
      onError: () => {
        if (current?.batcher === batcher) showSave('failed');
        scheduleRetry();
      },
    },
  );
  doc.on('update', (_u: Uint8Array, origin: unknown) => {
    if (
      origin !== FROM_HOST &&
      origin !== AI_EDIT_ORIGIN &&
      current?.batcher === batcher
    ) {
      showSave('pending');
    }
  });
  return { doc, batcher };
}

let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Tries a failed save again after a pause, while the host stays connected. */
function scheduleRetry(): void {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    // Offline, reconnecting runs the save instead.
    if (!connected) return;
    void saveNow().then((ok) => {
      if (!ok) scheduleRetry();
    });
  }, 5000);
}

/**
 * Closes the open page. Its edits are saved first; if the host can't take
 * them now, the document stays in memory and is saved on the next attempt.
 */
async function closePage(keepEdits = true): Promise<void> {
  const session = current;
  if (!session) return;
  historyView.hide();
  current = undefined;
  shortcuts.setCurrent(undefined);
  session.editor.destroy();
  editorElement.replaceChildren();
  linkMenu.hide();
  taskMenu.hide();
  slashMenu.hide();
  embedPrompt.cancel();
  hideMakeTask();
  commentsPanel.setPage(undefined);
  showBacklinks([]);
  dailyPanel.hide();
  pageView.hidden = true;
  if (!keepEdits) {
    dropSession(session);
    return;
  }
  unsaved.add(session);
  updateWatch();
  await saveNow();
}

function dropSession(session: Session): void {
  unsaved.delete(session);
  session.batcher.destroy();
  session.doc.destroy();
  updateWatch();
}

/** Sends pending text edits and renames now. Resolves false if any failed. */
async function saveNow(): Promise<boolean> {
  clearTimeout(renameTimer);
  const renames = [...pendingRenames];
  const work: Promise<unknown>[] = renames.map(async ([id, title]) => {
    await api.call('pages.rename', { id, title });
    renameCount += 1;
    shortcuts.changed();
    // Keep a newer title typed while this one was on its way.
    if (pendingRenames.get(id) === title) pendingRenames.delete(id);
  });
  if (current) work.push(current.batcher.flush());
  for (const session of unsaved) {
    work.push(
      session.batcher.flush().then(() => {
        // Skip a session that was reopened while this flush ran.
        if (unsaved.has(session) && !session.batcher.dirty) {
          dropSession(session);
        }
      }),
    );
  }
  const results = await Promise.allSettled(work);
  const ok = results.every((r) => r.status === 'fulfilled');
  if (!ok) {
    showSave('failed');
    scheduleRetry();
  } else if (
    current &&
    !current.batcher.dirty &&
    !pendingRenames.has(current.id)
  ) {
    showSave('saved');
  }
  return ok && unsaved.size === 0;
}

titleInput.addEventListener('input', () => {
  if (!current) return;
  const title = titleInput.value;
  const page = pages.find((p) => p.id === current?.id);
  if (page) page.title = title;
  pendingRenames.set(current.id, title);
  showSave('pending');
  renderTree();
  shortcuts.render();
  clearTimeout(renameTimer);
  renameTimer = setTimeout(() => void saveNow(), 400);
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

/** Saves pages and task descriptions. Resolves false if anything failed. */
async function saveAll(): Promise<boolean> {
  const [pagesSaved, tasksSaved] = await Promise.all([
    saveNow(),
    tasksView.saveNow(),
  ]);
  return pagesSaved && tasksSaved;
}

newPageButton.addEventListener('click', () => run(createPage(null)));
const templateMenu = createTemplateMenu({
  button: templateButton,
  menu: $('#template-menu'),
  choices: () => templateChoices(pages.map(withLocalTitle)),
  choose: (choice) => run(createFromTemplate(choice)),
});
pageTemplateToggle.addEventListener('click', () => run(toggleTemplate()));
api.onFlushRequest(saveAll);

// ── Search ─────────────────────────────────────────────────────────────────

const palette: ReturnType<typeof createPalette> = createPalette({
  root: $('#palette'),
  input: $<HTMLInputElement>('#palette-input'),
  list: $<HTMLUListElement>('#palette-results'),
  search: async (query) => {
    // One failing list must not hide the other.
    const [found, tasks] = await Promise.allSettled([
      api.call('pages.search', { query }),
      api.call('tasks.list'),
    ]);
    if (found.status === 'rejected' && tasks.status === 'rejected') {
      throw found.reason;
    }
    for (const failed of [found, tasks]) {
      if (failed.status === 'rejected') showError(failed.reason);
    }
    return withTaskHits(
      query,
      tasks.status === 'fulfilled' ? tasks.value : [],
      found.status === 'fulfilled' ? found.value.map(pageHit) : [],
    );
  },
  related: (query) => api.call('search.meaning', { query }),
  recent: () => recentPages(pages.map(withLocalTitle)),
  open: (hit) => {
    if (hit.kind === 'task') {
      showTasks(hit.id);
      return;
    }
    focusedId = hit.id;
    showPages(hit.id);
    run(openPage(hit.id).then(() => current?.editor.commands.focus('end')));
  },
  onError: showError,
});

function openSearch(): void {
  if (!connected) return;
  // Send typed text first, so search sees the latest words.
  void saveAll();
  palette.show();
}

searchButton.addEventListener('click', openSearch);
document.addEventListener('keydown', (event) => {
  const mod = navigator.platform.startsWith('Mac')
    ? event.metaKey
    : event.ctrlKey;
  if (
    mod &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'k'
  ) {
    event.preventDefault();
    openSearch();
  }
});

// ── AI ─────────────────────────────────────────────────────────────────────

const aiPanel = createAiPanel({
  root: $('#ai-panel'),
  api,
  context: () => {
    if (!current) return undefined;
    const { editor } = current;
    const { from, to } = editor.state.selection;
    return {
      id: current.id,
      title: titleInput.value,
      text: editor.getText({ blockSeparator: '\n\n' }),
      selection:
        from === to
          ? undefined
          : editor.state.doc.textBetween(from, to, '\n\n'),
    };
  },
  beforeSend: saveNow,
  onError: showError,
});

aiButton.addEventListener('click', () => aiPanel.toggle());

// ── Comments ───────────────────────────────────────────────────────────────

const commentsPanel = createCommentsPanel({
  root: $('#comments-panel'),
  api,
  editor: () => current?.editor,
  onChange: ({ visible, open }) => {
    document.body.classList.toggle('comments-open', visible);
    commentsButton.setAttribute('aria-pressed', String(visible));
    commentsButton.textContent = open > 0 ? `Comments ${open}` : 'Comments';
  },
  onError: showError,
});

commentsButton.addEventListener('click', () => {
  if (
    !commentsPanel.visible &&
    (tasksView.visible || historyView.visible || projectsView.visible)
  )
    return;
  commentsPanel.toggle();
});
document.addEventListener('keydown', (event) => {
  const mod = navigator.platform.startsWith('Mac')
    ? event.metaKey
    : event.ctrlKey;
  if (
    mod &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'j' &&
    connected
  ) {
    event.preventDefault();
    aiPanel.toggle();
  }
});

// ── Images ─────────────────────────────────────────────────────────────────

/** Stores a pasted or dropped image and returns the URL the page shows. */
async function uploadImage(file: File): Promise<string | undefined> {
  try {
    const { type, bytes } = await prepareImage(file);
    const { id } = await api.call('files.upload', {
      type,
      data: toBase64(bytes),
    });
    return fileUrl(id);
  } catch (error) {
    showError(error);
    return undefined;
  }
}

/** Opens the file picker for the slash menu's Image; none if cancelled. */
function chooseImages(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

// ── Slash menu ─────────────────────────────────────────────────────────────

const slashMenu = createSlashMenu({
  root: $('#slash-menu'),
  commands: () => (current ? slashCommands(current.editor) : []),
  choose: (command, query) => {
    if (current) runSlashCommand(current.editor, query.range, command.id);
  },
});

const embedPrompt = createEmbedPrompt($<HTMLFormElement>('#embed-prompt'));

/** Asks for the address to embed, under the cursor, then refocuses `editor`. */
async function askEmbedUrl(editor: Editor): Promise<string | undefined> {
  const coords = editor.view.coordsAtPos(editor.state.selection.from);
  const url = await embedPrompt.ask(coords);
  // Back to the page, unless the user moved on to another field.
  const active = document.activeElement;
  const away =
    !!active && active !== document.body && !active.closest('#embed-prompt');
  if (!editor.isDestroyed && (url || !away)) editor.commands.focus();
  return url;
}

// ── Links ──────────────────────────────────────────────────────────────────

/** What a link card shows, fetched by the host. */
async function previewLink(url: string) {
  try {
    const preview = await api.call('links.preview', { url });
    return {
      url: preview.url,
      title: preview.title,
      description: preview.description,
      siteName: preview.siteName,
      image: preview.image ? fileUrl(preview.image) : '',
    };
  } catch {
    return undefined; // The card keeps showing the plain address.
  }
}

// Links open on Ctrl+click (Cmd on macOS). A link card also opens on a
// click once it is selected, so the first click only selects it (to move or
// delete it), and a plain click in text still places the cursor.
let cardWasSelected = false;
editorElement.addEventListener('mousedown', (event) => {
  const card = (event.target as Element).closest('.link-card');
  cardWasSelected = !!card?.classList.contains('ProseMirror-selectednode');
});
editorElement.addEventListener('click', (event) => {
  const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (!link) return;
  event.preventDefault();
  const mod = navigator.platform.startsWith('Mac')
    ? event.metaKey
    : event.ctrlKey;
  const isWeb = /^https?:$/.test(new URL(link.href).protocol);
  if (isWeb && (mod || (link.matches('.link-card') && cardWasSelected))) {
    api.openExternal(link.href).catch(showError);
  }
});

// ── Page links ─────────────────────────────────────────────────────────────

/** Page titles by id, rebuilt with the tree. */
let titles = new Map<string, string>();

/** A page's title as link chips show it, or undefined once it is deleted. */
function pageTitle(id: string): string | undefined {
  return titles.get(id);
}

const linkMenu = createLinkMenu({
  root: $('#link-menu'),
  pages: () => pages,
  currentId: () => current?.id,
  choose: (choice, query) => run(linkTo(choice, query)),
});
// Clicking elsewhere closes the menu, as Escape does; the menu itself keeps
// the editor focused.
editorElement.addEventListener('focusout', () => {
  if (current) {
    dismissLinkMenu(current.editor);
    dismissTaskMenu(current.editor);
    dismissSlashMenu(current.editor);
  }
  linkMenu.hide();
  taskMenu.hide();
  slashMenu.hide();
});

/** Puts a chip for the chosen page where `[[query` was typed. */
async function linkTo(choice: LinkChoice, query: LinkQuery): Promise<void> {
  const session = current;
  if (!session) return;
  let page: Page;
  if (choice.kind === 'page') {
    page = choice.page;
  } else {
    page = await api.call('pages.create', {
      parentId: null,
      title: choice.title,
    });
    pages.push(page);
    renderTree();
    empty.hidden = true;
  }
  if (current !== session) return;
  const { editor } = session;
  // Creating the page took a moment, and typing or another window may have
  // moved the text: find the `[[` at the cursor again, or link at the cursor.
  const { selection } = editor.state;
  const { $from } = selection;
  const again = $from.parent.isTextblock
    ? findLinkQuery(
        $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'),
        $from.pos,
      )
    : undefined;
  const range =
    selection.empty && again?.query.startsWith(query.query)
      ? again.range
      : { from: selection.from, to: selection.to };
  insertPageLink(editor, range, page);
}

let backlinksSequence = 0;

/** Fetches and shows the pages that link to the open page. */
async function loadBacklinks(): Promise<void> {
  const sequence = ++backlinksSequence;
  const id = current?.id;
  if (!id) return showBacklinks([]);
  // Offline: keep what is shown; reconnecting refreshes it.
  if (!connected) return;
  let backlinks: PageRef[];
  try {
    ({ backlinks } = await api.call('pages.links', { id }));
  } catch {
    // Deleted meanwhile, or the host went away: keep what is shown.
    return;
  }
  if (sequence !== backlinksSequence || current?.id !== id) return;
  showBacklinks(backlinks);
}

function showBacklinks(backlinks: PageRef[]): void {
  backlinksSection.hidden = backlinks.length === 0;
  backlinksList.replaceChildren(
    ...backlinks.map(({ id, title }) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = pendingRenames.get(id) ?? (title || 'Untitled');
      button.addEventListener('click', () => {
        focusedId = id;
        run(openPage(id));
      });
      item.append(button);
      return item;
    }),
  );
}

// ── Favourites and recent ──────────────────────────────────────────────────

const shortcuts = createShortcuts({
  root: $('#shortcuts'),
  api,
  open: (target) => {
    if (target.kind === 'task') {
      showTasks(target.id);
      return;
    }
    focusedId = target.id;
    showPages(target.id);
    run(openPage(target.id));
  },
  localTitle: (target) =>
    target.kind === 'page' ? pendingRenames.get(target.id) : undefined,
  onError: showError,
});
const pageStar = shortcuts.starButton('page');
titleInput.after(pageStar.element);

// ── Task chips ─────────────────────────────────────────────────────────────

/** Every task as last loaded, for chips and the `/task` menu. */
let taskList: readonly Task[] = [];
let tasksById = new Map<string, Task>();
let tasksByKey = new Map<string, Task>();
/** The open task description's editor, whose chips also need redrawing. */
let descriptionEditor: Editor | undefined;
let tasksSequence = 0;
/** Set once tasks have loaded; until then chips don't call tasks deleted. */
let tasksReady = false;
/** A task being made from a selection or `/task`; one at a time. */
let creatingTask = false;

/** The open page's project, which tasks made in it join. */
function currentProject(): string | null {
  return pages.find((p) => p.id === current?.id)?.projectId ?? null;
}

/** Keeps the tasks chips show, and redraws the chips. */
function setTasks(list: readonly Task[]): void {
  tasksReady = true;
  taskList = list;
  tasksById = new Map(list.map((task) => [task.id, task]));
  tasksByKey = new Map(list.map((task) => [task.key, task]));
  if (current) refreshTaskMentions(current.editor);
  if (descriptionEditor) refreshTaskMentions(descriptionEditor);
  renderDaily();
  projectHome.render();
}

async function loadTasks(): Promise<void> {
  const sequence = ++tasksSequence;
  const list = await api.call('tasks.list');
  if (sequence === tasksSequence) setTasks(list);
}

const taskChipOptions = {
  task: (id: string): TaskChipInfo | undefined => tasksById.get(id),
  taskByKey: (key: string): TaskChipInfo | undefined => tasksByKey.get(key),
  openTask: (id: string) => showTasks(id),
  tasksReady: () => tasksReady,
};

const taskMenu = createTaskMenu({
  root: $('#task-menu'),
  tasks: () => taskList,
  choose: (choice, query) => run(mentionTask(choice, query)),
});

/** Adds a task the host just made, so its chip shows it at once. */
function addTask(task: Task): void {
  tasksSequence += 1;
  setTasks([...taskList.filter((t) => t.id !== task.id), task]);
}

/** Puts a chip for the chosen task where `/task query` was typed. */
async function mentionTask(
  choice: TaskChoice,
  query: SuggestQuery,
): Promise<void> {
  const session = current;
  if (!session) return;
  let task: Task;
  if (choice.kind === 'task') {
    task = choice.task;
  } else {
    if (creatingTask) return;
    creatingTask = true;
    try {
      task = await api.call('tasks.create', {
        title: choice.title,
        projectId: currentProject(),
      });
    } finally {
      creatingTask = false;
    }
    addTask(task);
  }
  if (current !== session) return;
  const { editor } = session;
  // Creating the task took a moment: find the `/task` at the cursor again,
  // or put the chip at the cursor.
  const { selection } = editor.state;
  const { $from } = selection;
  const again = $from.parent.isTextblock
    ? findTaskQuery(
        $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'),
        $from.pos,
      )
    : undefined;
  const range =
    selection.empty && again?.query.startsWith(query.query)
      ? again.range
      : { from: selection.from, to: selection.to };
  insertTaskMention(editor, range, task);
}

/** Makes a task from the selected text and puts its chip in its place. */
async function makeTaskFromSelection(): Promise<void> {
  const session = current;
  if (!session || !connected || creatingTask) return;
  const { editor } = session;
  const title = selectedTitle(editor);
  if (!title) return;
  const { from, to } = editor.state.selection;
  hideMakeTask();
  // Follow the selection through edits made while the task is created.
  const range = followRange(editor, { from, to });
  creatingTask = true;
  let task: Task;
  let now: { from: number; to: number };
  try {
    task = await api.call('tasks.create', {
      title,
      projectId: currentProject(),
    });
  } finally {
    creatingTask = false;
    now = range.stop();
  }
  addTask(task);
  if (current !== session || editor.isDestroyed) {
    status.textContent = `Created ${task.key}.`;
    return;
  }
  replaceSelectionWithTask(editor, { ...now, text: title }, task);
}

function hideMakeTask(): void {
  makeTaskButton.hidden = true;
  addCommentButton.hidden = true;
}

/** Shows "Make task" above selected text while the editor has focus. */
function watchSelection(editor: Editor): void {
  const update = () => {
    if (
      !connected ||
      !editor.isFocused ||
      editor.isDestroyed ||
      !selectedTitle(editor)
    ) {
      hideMakeTask();
      return;
    }
    const { to } = editor.state.selection;
    const coords = editor.view.coordsAtPos(to);
    makeTaskButton.hidden = false;
    const width = makeTaskButton.offsetWidth;
    makeTaskButton.style.left = `${Math.max(8, Math.min(coords.left, window.innerWidth - width - 8))}px`;
    makeTaskButton.style.top = `${Math.max(8, coords.top - makeTaskButton.offsetHeight - 6)}px`;
    // Comment sits beside it, or before it near the right edge.
    addCommentButton.hidden = false;
    const left = parseFloat(makeTaskButton.style.left);
    const commentWidth = addCommentButton.offsetWidth;
    addCommentButton.style.left = `${
      left + width + 4 + commentWidth <= window.innerWidth - 8
        ? left + width + 4
        : Math.max(8, left - commentWidth - 4)
    }px`;
    addCommentButton.style.top = makeTaskButton.style.top;
  };
  editor.on('selectionUpdate', update);
  editor.on('focus', update);
  editor.on('blur', hideMakeTask);
}

// It is placed once; scrolling or resizing would leave it behind.
mainArea.addEventListener('scroll', hideMakeTask, true);
window.addEventListener('resize', hideMakeTask);
// The button must not take the selection away from the editor.
makeTaskButton.addEventListener('mousedown', (event) => event.preventDefault());
makeTaskButton.addEventListener('click', () => run(makeTaskFromSelection()));
addCommentButton.addEventListener('mousedown', (event) =>
  event.preventDefault(),
);
addCommentButton.addEventListener('click', () => {
  hideMakeTask();
  commentsPanel.startComment();
});
editorElement.addEventListener(
  'keydown',
  (event) => {
    const mod = navigator.platform.startsWith('Mac')
      ? event.metaKey
      : event.ctrlKey;
    if (
      mod &&
      event.shiftKey &&
      !event.altKey &&
      event.key === 'Enter' &&
      current &&
      selectedTitle(current.editor)
    ) {
      event.preventDefault();
      event.stopPropagation();
      run(makeTaskFromSelection());
    } else if (
      mod &&
      event.altKey &&
      !event.shiftKey &&
      // AltGr is Ctrl+Alt on Windows: leave it to type with.
      !event.getModifierState('AltGraph') &&
      (event.key.toLowerCase() === 'm' ||
        // Option changes the key on a Mac.
        (navigator.platform.startsWith('Mac') && event.code === 'KeyM')) &&
      current &&
      connected
    ) {
      event.preventDefault();
      event.stopPropagation();
      hideMakeTask();
      commentsPanel.startComment();
    }
  },
  true,
);

// ── Tasks ──────────────────────────────────────────────────────────────────

const tasksView = createTasksView({
  root: $('#tasks'),
  api,
  onError: showError,
  openPage: (id) => {
    focusedId = id;
    showPages();
    run(openPage(id));
  },
  // The view's copy is newer than any list still on its way.
  onTasks: (list) => {
    tasksSequence += 1;
    setTasks(list);
  },
  mountEditor: (element, doc) => {
    const editor = createPageEditor({
      element,
      doc,
      uploadImage,
      onImageError: showError,
      previewLink,
      ...taskChipOptions,
    });
    descriptionEditor = editor;
    return {
      destroy: () => {
        if (descriptionEditor === editor) descriptionEditor = undefined;
        editor.destroy();
        element.replaceChildren();
      },
      focus: () => editor.commands.focus('end'),
      applyAiUpdate: (update) => applyAiUpdate(editor, doc, update),
    };
  },
  starButton: shortcuts.starButton('task'),
  onTasksChanged: () => shortcuts.changed(),
  onTaskShown: (id) => {
    shortcuts.setCurrent(id ? { kind: 'task', id } : undefined);
    if (id) shortcuts.opened({ kind: 'task', id });
  },
  projects: () => projects,
});
tasksView.setProject(selectedProject);

/**
 * Shows the task list in place of the page, or one task when `taskId` is
 * given; the page stays open behind it.
 */
function showTasks(taskId?: string): void {
  historyView.hide();
  hideProjects();
  commentsPanel.hide();
  hideHome();
  mainArea.dataset.view = 'tasks';
  tasksButton.setAttribute('aria-pressed', 'true');
  if (!taskId) shortcuts.setCurrent(undefined);
  run(tasksView.show(taskId));
}

/**
 * Leaves the task view for the pages. `next` is the page about to open;
 * left out, the page that stayed open behind the tasks shows again.
 */
function showPages(next?: string): void {
  historyView.hide();
  hideProjects();
  hideHome();
  if (!tasksView.visible) return;
  // Changes made in the task view don't come back as events: chips and the
  // daily note's lists need them.
  if (connected) run(loadTasks());
  delete mainArea.dataset.view;
  tasksButton.setAttribute('aria-pressed', 'false');
  tasksView.hide();
  shortcuts.setCurrent(current ? { kind: 'page', id: current.id } : undefined);
  // Going back to that page counts as opening it; openPage skips a page
  // that is already open, so record it here.
  if (current && (next === undefined || next === current.id)) {
    shortcuts.opened({ kind: 'page', id: current.id });
  }
}

tasksButton.addEventListener('click', () => {
  if (tasksView.visible) showPages();
  else showTasks();
});

// ── History ────────────────────────────────────────────────────────────────

const historyView = createHistoryView({
  root: $('#history'),
  api,
  current: () =>
    current && { id: current.id, title: titleInput.value, doc: current.doc },
  mountPreview: (element, doc) => {
    const editor = createPageEditor({
      element,
      doc,
      pageTitle,
      openPage: (target) => {
        // After the click is handled: leaving History destroys this editor.
        setTimeout(() => {
          focusedId = target;
          showPages();
          run(openPage(target));
        });
      },
    });
    editor.setEditable(false);
    return () => {
      editor.destroy();
      element.replaceChildren();
    };
  },
  pageTitle,
  saveNow,
  applyRestore: (id, update) => {
    // As the AI's changes are: one step that Ctrl+Z takes back.
    if (current?.id === id) applyAiUpdate(current.editor, current.doc, update);
  },
  onClose: (hadFocus) => {
    if (mainArea.dataset.view === 'history') delete mainArea.dataset.view;
    historyButton.setAttribute('aria-pressed', 'false');
    if (hadFocus) current?.editor.commands.focus();
  },
  onNotice: showNotice,
  onError: showError,
});

function showHistory(): void {
  if (!current || !connected) return;
  showPages();
  commentsPanel.hide();
  mainArea.dataset.view = 'history';
  historyButton.setAttribute('aria-pressed', 'true');
  run(historyView.show());
}

historyButton.addEventListener('click', () => {
  if (historyView.visible) historyView.hide();
  else showHistory();
});

// ── Daily notes ────────────────────────────────────────────────────────────

/** Every daily note, oldest first, as last loaded with the page list. */
let dailyNotes: DailyNote[] = [];

const dailyPanel = createDailyPanel({
  root: $('#daily'),
  openTask: (id) => showTasks(id),
  goTo: (note) => {
    focusedId = note.pageId;
    showPages(note.pageId);
    run(openPage(note.pageId));
  },
  openToday: () => run(openToday()),
});

/** Shows the daily bar and tasks when the open page is a daily note. */
function renderDaily(): void {
  const note = current && dailyNotes.find((n) => n.pageId === current?.id);
  if (!note) {
    dailyPanel.hide();
    return;
  }
  dailyPanel.show({
    day: note.date,
    today: localDay(),
    notes: dailyNotes,
    tasks: taskList,
    tasksReady,
  });
}

let openingToday = false;

/** Opens today's note, which the host makes from the template if missing. */
async function openToday(): Promise<void> {
  if (!connected || openingToday) return;
  // One at a time, so holding Ctrl+D doesn't send a call per repeat.
  openingToday = true;
  // A refresh meanwhile must not open some other page itself.
  opening += 1;
  try {
    const date = localDay();
    // Anything the user opens meanwhile wins over this note.
    const sequence = openSequence;
    const view = mainArea.dataset.view;
    // The day's lists should be current, whatever changed meanwhile.
    void loadTasks().catch(() => undefined);
    const { page, created } = await api.call('daily.open', {
      date,
      title: dailyTitle(date),
    });
    // A new note may come with a new Daily notes page: list both.
    if (created || !dailyNotes.some((n) => n.pageId === page.id)) {
      await refresh();
    }
    if (sequence !== openSequence || mainArea.dataset.view !== view) return;
    focusedId = page.id;
    renderTree();
    showPages(page.id);
    await openPage(page.id);
    renderDaily();
    const opened = current;
    if (created && opened?.id === page.id) {
      opened.editor.commands.focus(firstEmptyLine(opened.editor.state.doc));
    }
  } finally {
    opening -= 1;
    openingToday = false;
  }
}

todayButton.addEventListener('click', () => run(openToday()));
document.addEventListener('keydown', (event) => {
  const mod = navigator.platform.startsWith('Mac')
    ? event.metaKey
    : event.ctrlKey;
  if (
    mod &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'd'
  ) {
    event.preventDefault();
    run(openToday());
  }
});
// Left open overnight, the note that counts as today changes.
window.addEventListener('focus', renderDaily);
(function atMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  setTimeout(
    () => {
      renderDaily();
      atMidnight();
    },
    next.getTime() - now.getTime() + 1000,
  );
})();
// ── Projects ───────────────────────────────────────────────────────────────

let projectsSequence = 0;

/** Loads the projects, and shows all of them if the chosen one is gone. */
async function loadProjects(): Promise<void> {
  const sequence = ++projectsSequence;
  const list = await api.call('projects.list');
  if (sequence !== projectsSequence) return;
  setProjects(list);
}

function setProjects(list: Project[]): void {
  projects = list;
  renderProjectSwitch();
  if (
    selectedProject !== undefined &&
    !projects.some((p) => p.id === selectedProject)
  ) {
    run(selectProject(undefined));
  } else {
    renderTree();
    showEmpty();
  }
  projectsView.render();
  projectHome.render();
  if (tasksView.visible) void tasksView.refresh().catch(showError);
}

function projectLabel(project: Project): string {
  return project.icon ? `${project.icon} ${project.name}` : project.name;
}

function renderProjectSwitch(): void {
  const options = [
    new Option('All projects', ''),
    ...projects.map((p) => new Option(projectLabel(p), p.id)),
  ];
  projectSwitch.replaceChildren(...options);
  projectSwitch.value = selectedProject ?? '';
  homeButton.disabled = !homeEnabled();
}

/**
 * Shows only project `id`'s pages and tasks, or everything when undefined.
 * The open page stays open if it is in the project; otherwise the
 * project's first page opens.
 */
async function selectProject(id: string | undefined): Promise<void> {
  selectedProject = id;
  if (id === undefined) localStorage.removeItem(PROJECT_KEY);
  else localStorage.setItem(PROJECT_KEY, id);
  renderProjectSwitch();
  tasksView.setProject(id);
  // The home follows the project chosen; with none there is no home.
  if (id === undefined) hideHome();
  renderTree();
  const page = pages.find((p) => p.id === current?.id);
  if (id !== undefined && page && page.projectId !== id) {
    await closePage();
    await openFirstShown();
  } else if (!current && opening === 0) {
    await openFirstShown();
  }
  showEmpty();
}

projectSwitch.addEventListener('change', () =>
  run(selectProject(projectSwitch.value || undefined)),
);

const isSubpage = () =>
  pages.find((p) => p.id === current?.id)?.parentId != null;
let pageProjectBusy = false;

/** The open page's project, in the menu beside its title. */
function renderPageProject(): void {
  const page = pages.find((p) => p.id === current?.id);
  if (!page) return;
  const options = [
    new Option('No project', ''),
    ...projects.map((p) => new Option(projectLabel(p), p.id)),
  ];
  if (page.projectId && !projects.some((p) => p.id === page.projectId)) {
    options.push(new Option('Project', page.projectId));
  }
  if (document.activeElement !== pageProject) {
    pageProject.replaceChildren(...options);
    pageProject.value = page.projectId ?? '';
  }
  pageProject.disabled = !connected || pageProjectBusy;
  // A subpage is in its top page's project: say so instead of a menu.
  const subpage = isSubpage();
  pageProject.hidden = subpage;
  pageProjectNote.hidden = !subpage || page.projectId === null;
  const project = projects.find((p) => p.id === page.projectId);
  pageProjectNote.textContent = project
    ? `In ${projectLabel(project)}, with its top page`
    : '';
}

async function movePageToProject(projectId: string | null): Promise<void> {
  const page = pages.find((p) => p.id === current?.id);
  if (!page || page.parentId !== null || page.projectId === projectId) return;
  pageProjectBusy = true;
  pageProject.disabled = true;
  try {
    // Last among the project's top-level pages.
    await movePage(page.id, {
      parentId: null,
      index: Number.MAX_SAFE_INTEGER,
      projectId,
    });
  } catch (error) {
    pageProject.value = page.projectId ?? '';
    throw error;
  } finally {
    pageProjectBusy = false;
    renderPageProject();
  }
  if (selectedProject !== undefined && projectId !== selectedProject) {
    const to = projects.find((p) => p.id === projectId);
    showNotice(
      `Moved to ${to ? to.name : 'no project'}. It stays open here; choose All projects to find it in the list.`,
    );
  }
}

pageProject.addEventListener('change', () =>
  run(movePageToProject(pageProject.value || null)),
);

const projectsView = createProjectsView({
  root: $('#projects'),
  api,
  projects: () => projects,
  onProject: (project) => {
    projectsSequence += 1;
    const known = projects.some((p) => p.id === project.id);
    setProjects(
      known
        ? projects.map((p) => (p.id === project.id ? project : p))
        : [...projects, project],
    );
  },
  onDeleted: (id) => {
    projectsSequence += 1;
    setProjects(projects.filter((p) => p.id !== id));
    // Its pages and tasks are now in no project.
    run(refresh());
    if (tasksView.visible) run(tasksView.refresh());
    else run(loadTasks());
  },
  onSelect: (id) => {
    run(selectProject(id));
    showHome();
  },
  onError: showError,
});

function showProjects(): void {
  if (!connected) return;
  showPages();
  commentsPanel.hide();
  mainArea.dataset.view = 'projects';
  projectsButton.setAttribute('aria-pressed', 'true');
  projectsView.show();
}

function hideProjects(): void {
  if (!projectsView.visible) return;
  projectsView.hide();
  if (mainArea.dataset.view === 'projects') delete mainArea.dataset.view;
  projectsButton.setAttribute('aria-pressed', 'false');
}

projectsButton.addEventListener('click', () => {
  if (projectsView.visible) hideProjects();
  else showProjects();
});

// ── Project home ───────────────────────────────────────────────────────────

const projectHome = createProjectHome({
  root: $('#project-home'),
  project: () => projects.find((p) => p.id === selectedProject),
  // Titles still being typed, as the sidebar shows them.
  pages: () => pages.map(withLocalTitle),
  tasks: () => taskList,
  tasksReady: () => tasksReady,
  openPage: (id) => {
    focusedId = id;
    renderTree();
    showPages(id);
    // The clicked button is hidden now: keep the keyboard in the page.
    run(openPage(id).then(() => current?.editor.commands.focus('start')));
  },
  openTask: (id) => showTasks(id),
  openFolder: (path) =>
    api.openFolder(path).catch((error: unknown) => {
      // Electron wraps errors thrown in the main process.
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        message.replace(
          /^Error invoking remote method '[^']+': (Error: )?/,
          '',
        ),
      );
    }),
  editProjects: () => showProjects(),
  onError: showError,
});

/** Shows the chosen project's home in place of the page. */
function showHome(): void {
  if (!connected || selectedProject === undefined) return;
  showPages();
  commentsPanel.hide();
  mainArea.dataset.view = 'home';
  homeButton.setAttribute('aria-pressed', 'true');
  projectHome.show();
  // Changes made in the task view raise no event here: list them as they are.
  run(loadTasks());
}

/** Home opens for a chosen project, and can always be closed once open. */
function homeEnabled(): boolean {
  return (
    (connected && selectedProject !== undefined) ||
    document.querySelector('#project-home')?.hasAttribute('hidden') === false
  );
}

function hideHome(): void {
  if (!projectHome.visible) return;
  projectHome.hide();
  if (mainArea.dataset.view === 'home') delete mainArea.dataset.view;
  homeButton.setAttribute('aria-pressed', 'false');
  homeButton.disabled = !homeEnabled();
}

homeButton.addEventListener('click', () => {
  if (projectHome.visible) showPages();
  else showHome();
});
