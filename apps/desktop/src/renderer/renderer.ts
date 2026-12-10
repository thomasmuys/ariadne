import {
  applyAiUpdate,
  createPageEditor,
  pageBodyLabel,
  dismissLinkMenu,
  dismissSlashMenu,
  dismissTaskMenu,
  fromBase64,
} from '@ariadne/editor';
import type { ShortcutTarget, Task } from '@ariadne/contracts';
import * as Y from 'yjs';
import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { createAiPanel } from './ai-panel.ts';
import { createCommentsPanel } from './comments-panel.ts';
import { createChatSwitch } from './conversations/chat-switch.ts';
import { createDailyNotes } from './daily-notes.ts';
import { createEditorTools } from './editor-tools.ts';
import { createHistoryView } from './history-view.ts';
import { createPageLinks } from './page-links.ts';
import { createPageSessions } from './page-sessions.ts';
import { createPageSidebar } from './page-sidebar.ts';
import { createBrowserView } from './browser/browser-view.ts';
import { createNotice } from './notice.ts';
import { createMainView } from './main-view.ts';
import { createRunsView, type RunsTarget } from './runs/runs-view.ts';
import { taskPrompt } from './runs/task-prompt.ts';
import {
  $,
  onCommandKey,
  FROM_HOST,
  PROJECT_KEY,
  type Shell,
} from './shell.ts';
import { createSearchPalette } from './search-palette.ts';
import { createShortcuts } from './shortcuts.ts';
import { createSidebarFooter } from './sidebar-footer.ts';
import { createSidebarProjects } from './sidebar-projects.ts';
import { createSidebarToggle } from './sidebar-toggle.ts';
import { createTaskChips } from './task-chips.ts';
import { showTimerInTitle } from './time/timer-title.ts';
import { createTasksView } from './tasks-view.ts';

declare global {
  interface Window {
    ariadne: AriadneBridge;
  }
}

// The main window. Each part lives in its own module; this file makes them,
// shares `shell` between them, and switches between the views.

const api = window.ariadne;
const { showNotice, showError, run } = createNotice($('#notice'));
const titleInput = $<HTMLTextAreaElement>('#page-title');
const editorElement = $('#editor');
const searchButton = $<HTMLButtonElement>('#open-search');
const aiButton = $<HTMLButtonElement>('#open-ai');
const tasksButton = $<HTMLButtonElement>('#open-tasks');
const runsButton = $<HTMLButtonElement>('#open-runs');
const chatButton = $<HTMLButtonElement>('#open-chat');
const todayButton = $<HTMLButtonElement>('#open-today');
const mainArea = $('main');
const historyButton = $<HTMLButtonElement>('#open-history');
const commentsButton = $<HTMLButtonElement>('#open-comments');

let everConnected = false;

const shell: Shell = {
  api,
  pages: [],
  projects: [],
  selectedProject: localStorage.getItem(PROJECT_KEY) ?? undefined,
  connected: false,
  current: undefined,
  unsaved: new Set(),
  pendingRenames: new Map(),
  focusedId: undefined,
  opening: 0,
  openSequence: 0,
  renameCount: 0,
  taskList: [],
  tasksReady: false,
  dailyNotes: [],
  titles: new Map(),
  run,
  showError,
  showNotice,
  openPage: (id) => sessions.openPage(id),
  closePage: (keepEdits) => sessions.closePage(keepEdits),
  dropSession: (session) => sessions.dropSession(session),
  saveAll,
  refresh: () => sidebar.refresh(),
  renderTree: () => sidebar.renderTree(),
  showEmpty: () => sidebar.showEmpty(),
  openFirstShown: () => sidebar.openFirstShown(),
  loadBacklinks: () => links.loadBacklinks(),
  showPages,
  showTasks,
  loadTasks: () => chips.loadTasks(),
  renderDaily: () => daily.render(),
  renderPageProject: () => projects.renderPageProject(),
  renderHome: () => projects.renderHome(),
};

// ── Host connection ────────────────────────────────────────────────────────

const footer = createSidebarFooter(api);
createSidebarToggle({ button: $('#toggle-sidebar'), sidebar: $('#sidebar') });

function showHostState(state: HostConnectionState): void {
  footer.showHostState(state);
  const wasConnected = shell.connected;
  const connected = state.status === 'connected';
  shell.connected = connected;
  sidebar.setConnected(connected);
  searchButton.disabled = !connected;
  aiButton.disabled = !connected;
  tasksButton.disabled = !connected;
  runsButton.disabled = !connected && !runsView.visible;
  runsView.setConnected(connected);
  chatButton.disabled = !connected && !chat.view.visible;
  chat.setConnected(connected);
  todayButton.disabled = !connected;
  historyButton.disabled = !connected;
  projects.setConnected(connected);
  commentsButton.disabled = !connected;
  if (!connected) palette.hide();
  if (connected && !wasConnected) {
    // First connection, or back after a host restart: retry saves, refresh.
    const reconnected = everConnected;
    everConnected = true;
    // Tasks load alongside the pages, so the first page's chips show them.
    const tasksLoaded = chips.loadTasks();
    void Promise.all([
      saveAll()
        // Which pages show depends on the projects there are.
        .then(() => projects.loadProjects().catch(showError))
        .then(() => Promise.all([sidebar.refresh(), shortcuts.refresh()])),
      tasksLoaded,
    ])
      .then(() =>
        reconnected
          ? Promise.all([
              catchUp(),
              tasksView.catchUp(),
              runsView.catchUp(),
              chat.view.catchUp(),
              projects.catchUpHome(),
            ])
          : undefined,
      )
      .then(() => (tasksView.visible ? tasksView.refresh() : undefined))
      .catch(showError);
  }
}

// ── Changes made elsewhere ─────────────────────────────────────────────────

let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let tasksTimer: ReturnType<typeof setTimeout> | undefined;
let projectsTimer: ReturnType<typeof setTimeout> | undefined;

api.onHostEvent((event) => {
  if (event.event === 'projects.changed') {
    clearTimeout(projectsTimer);
    projectsTimer = setTimeout(() => {
      if (shell.connected)
        run(projects.loadProjects().then(() => runsView.projectsChanged()));
    }, 100);
    return;
  }
  if (event.event === 'tasks.changed') {
    // Task chips show each task's current title and status.
    clearTimeout(tasksTimer);
    tasksTimer = setTimeout(() => {
      if (shell.connected) run(chips.loadTasks());
    }, 100);
    return;
  }
  if (event.event === 'comments.changed') {
    commentsPanel.refresh(event.data.pageId);
    return;
  }
  if (event.event === 'backlinks.changed') {
    if (shell.current && event.data.ids.includes(shell.current.id)) {
      run(links.loadBacklinks());
    }
    return;
  }
  if (event.event === 'pages.changed') {
    // A burst of moves or renames needs only one list.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (shell.connected) run(sidebar.refresh());
    }, 100);
    return;
  }
  if (event.event !== 'page.updated') return;
  sessions.applyUpdate(event.data);
});

/** After a reconnect, merges in what changed on the host while away. */
async function catchUp(): Promise<void> {
  const session = shell.current;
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

// ── Pages ──────────────────────────────────────────────────────────────────

const sessions = createPageSessions(shell, {
  mountEditor: (doc) => {
    const editor = createPageEditor({
      element: editorElement,
      doc,
      uploadImage,
      onImageError: showError,
      previewLink: links.previewLink,
      pageTitle: links.pageTitle,
      openPage: (target) => {
        shell.focusedId = target;
        run(sessions.openPage(target));
      },
      linkMenu: links.linkMenu,
      ...chips.chipOptions,
      ...chat.links.chipOptions,
      taskMenu: chips.taskMenu,
      slashMenu,
      chooseImages,
      askEmbedUrl: () => askEmbedUrl(editor),
      openThreads: (ids) => commentsPanel.showThreads(ids),
      label: () => pageBodyLabel(titleInput.value),
    });
    chips.watchSelection(editor);
    editor.on('update', () => commentsPanel.passagesChanged());
    return editor;
  },
  onOpened: (id) => {
    commentsPanel.setPage(id);
    pageStar.show(id);
    shortcuts.setCurrent({ kind: 'page', id });
    shortcuts.opened({ kind: 'page', id });
  },
  beforeClose: () => {
    historyView.hide();
    shortcuts.setCurrent(undefined);
  },
  afterClose: () => {
    links.linkMenu.hide();
    chips.taskMenu.hide();
    slashMenu.hide();
    embedPrompt.cancel();
    chips.hideMakeTask();
    commentsPanel.setPage(undefined);
    links.showBacklinks([]);
    daily.hide();
  },
  catchUp,
  onTitleTyped: () => shortcuts.render(),
  onTitleStored: () => shortcuts.changed(),
});

const sidebar = createPageSidebar(shell, {
  onPagesChanged: () => shortcuts.changed(),
});

/** Saves pages and task descriptions. Resolves false if anything failed. */
async function saveAll(): Promise<boolean> {
  const [pagesSaved, tasksSaved] = await Promise.all([
    sessions.saveNow(),
    tasksView.saveNow(),
  ]);
  return pagesSaved && tasksSaved;
}

api.onFlushRequest(saveAll);
showTimerInTitle({ api });

// ── Search ─────────────────────────────────────────────────────────────────

const palette = createSearchPalette(shell, searchButton);

// ── AI ─────────────────────────────────────────────────────────────────────

const aiPanel = createAiPanel({
  root: $('#ai-panel'),
  api,
  context: () => {
    const { current } = shell;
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
  beforeSend: () => sessions.saveNow(),
  onError: showError,
});

aiButton.addEventListener('click', () => aiPanel.toggle());

// ── Comments ───────────────────────────────────────────────────────────────

const commentsPanel = createCommentsPanel({
  root: $('#comments-panel'),
  api,
  editor: () => shell.current?.editor,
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
    (tasksView.visible ||
      historyView.visible ||
      projects.projectsVisible ||
      runsView.visible ||
      chat.view.visible)
  )
    return;
  commentsPanel.toggle();
});
onCommandKey('j', () => {
  if (shell.connected) aiPanel.toggle();
});

// ── Images, slash menu and embeds ──────────────────────────────────────────

const { uploadImage, chooseImages, slashMenu, embedPrompt, askEmbedUrl } =
  createEditorTools(shell);

// ── Links ──────────────────────────────────────────────────────────────────

const links = createPageLinks(shell, () => chat.links.list());

// ── Favourites and recent ──────────────────────────────────────────────────

const shortcuts = createShortcuts({
  root: $('#shortcuts'),
  api,
  open: openItem,
  localTitle: (target) =>
    target.kind === 'page' ? shell.pendingRenames.get(target.id) : undefined,
  onError: showError,
});
const pageStar = shortcuts.starButton('page');
$('#save-state').after(pageStar.element);

// ── Task chips ─────────────────────────────────────────────────────────────

const chips = createTaskChips(shell, {
  openTask: (id) => showTasks(id),
  startComment: () => commentsPanel.startComment(),
});

// Clicking elsewhere closes the menus, as Escape does; the menus themselves
// keep the editor focused.
editorElement.addEventListener('focusout', () => {
  if (shell.current) {
    dismissLinkMenu(shell.current.editor);
    dismissTaskMenu(shell.current.editor);
    dismissSlashMenu(shell.current.editor);
  }
  links.linkMenu.hide();
  chips.taskMenu.hide();
  slashMenu.hide();
});

// ── Tasks ──────────────────────────────────────────────────────────────────

const tasksView = createTasksView({
  root: $('#tasks'),
  api,
  onError: showError,
  openPage: (id) => leaveForPage(id),
  // The view's copy is newer than any list still on its way.
  onTasks: (list) => chips.takeTasks(list),
  mountEditor: (element, doc, label) => {
    const editor = createPageEditor({
      element,
      doc,
      uploadImage,
      onImageError: showError,
      previewLink: links.previewLink,
      ...chips.chipOptions,
      ...chat.links.chipOptions,
      label: () => label,
    });
    chips.setDescriptionEditor(editor);
    return {
      destroy: () => {
        if (chips.descriptionEditor === editor) {
          chips.setDescriptionEditor(undefined);
        }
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
  projects: () => shell.projects,
  startRun: (task) => startRunFor(task),
  openRun: (id) => showRuns({ run: id }),
});
tasksView.setProject(shell.selectedProject);

/** Opens a page, task or conversation, or a web link outside the app. */
function openItem(target: ShortcutTarget | { kind: 'web'; url: string }) {
  if (target.kind === 'task') return showTasks(target.id);
  if (target.kind === 'conversation') return chat.show(target.id);
  if (target.kind === 'web') return run(api.openExternal(target.url));
  leaveForPage(target.id);
}

/**
 * Shows the task list in place of the page, or one task when `taskId` is
 * given; the page stays open behind it.
 */
function showTasks(taskId?: string): void {
  hideBrowser();
  historyView.hide();
  hideRuns();
  hideChat();
  projects.hideProjects();
  commentsPanel.hide();
  projects.hideHome();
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
  hideBrowser();
  historyView.hide();
  projects.hideProjects();
  projects.hideHome();
  hideRuns();
  hideChat();
  if (!tasksView.visible) return;
  // Changes made in the task view don't come back as events: chips and the
  // daily note's lists need them.
  if (shell.connected) run(chips.loadTasks());
  delete mainArea.dataset.view;
  tasksButton.setAttribute('aria-pressed', 'false');
  tasksView.hide();
  const { current } = shell;
  shortcuts.setCurrent(current ? { kind: 'page', id: current.id } : undefined);
  // Going back to that page counts as opening it; openPage skips a page
  // that is already open, so record it here.
  if (current && (next === undefined || next === current.id)) {
    shortcuts.opened({ kind: 'page', id: current.id });
  }
}

/** Leaves any other view for page `id` and opens it. */
function leaveForPage(id: string): void {
  shell.focusedId = id;
  showPages(id);
  run(sessions.openPage(id));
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
    shell.current && {
      id: shell.current.id,
      title: titleInput.value,
      doc: shell.current.doc,
    },
  mountPreview: (element, doc, label) => {
    const editor = createPageEditor({
      element,
      doc,
      label,
      pageTitle: links.pageTitle,
      openPage: (target) => {
        // After the click is handled: leaving History destroys this editor.
        setTimeout(() => {
          shell.focusedId = target;
          showPages();
          run(sessions.openPage(target));
        });
      },
    });
    editor.setEditable(false);
    return () => {
      editor.destroy();
      element.replaceChildren();
    };
  },
  pageTitle: links.pageTitle,
  saveNow: () => sessions.saveNow(),
  applyRestore: (id, update) => {
    // As the AI's changes are: one step that Ctrl+Z takes back.
    const { current } = shell;
    if (current?.id === id) applyAiUpdate(current.editor, current.doc, update);
  },
  onClose: (hadFocus) => {
    if (mainArea.dataset.view === 'history') delete mainArea.dataset.view;
    historyButton.setAttribute('aria-pressed', 'false');
    if (hadFocus) shell.current?.editor.commands.focus();
  },
  onNotice: showNotice,
  onError: showError,
});

function showHistory(): void {
  if (!shell.current || !shell.connected) return;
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

// ── Daily notes and projects ───────────────────────────────────────────────

const daily = createDailyNotes(shell);

const projects = createSidebarProjects(shell, {
  tasksView,
  movePage: (id, target) => sidebar.movePage(id, target),
  hideComments: () => commentsPanel.hide(),
  runs: {
    start: (projectId) => showRuns({ start: { projectId, prompt: '' } }),
    open: (id) => showRuns({ run: id }),
    showAll: () => showRuns(),
  },
});

// ── Claude Code runs ───────────────────────────────────────────────────────

const runsView = createRunsView({
  root: $('#runs'),
  api,
  projects: () => shell.projects,
  selectedProject: () => shell.selectedProject,
  editProjects: () => projects.showProjects(),
  openTask: (id) => showTasks(id),
  taskOf: (id) => shell.taskList.find((task) => task.id === id),
  openUrl: (url) => void api.openExternal(url).catch(showError),
  onNotice: showNotice,
  onError: showError,
});
runsView.setConnected(shell.connected);
// After the sidebar's own listener has switched the project.
$('#project-switch').addEventListener('change', () => runsView.setProject());

/** Claude Code runs, on `target` when given; the page stays open behind. */
const runsSwitch = createMainView({
  name: 'runs',
  main: mainArea,
  button: runsButton,
  view: runsView,
  showPages: () => showPages(),
  beforeShow: () => commentsPanel.hide(),
  connected: () => shell.connected,
  run,
});
const showRuns = (target?: RunsTarget) => runsSwitch.show(target);
const hideRuns = () => runsSwitch.hide();

/**
 * Opens the new run form for a task, its prompt the task's title at once
 * and its description once the host has it.
 */
function startRunFor(task: Task): void {
  if (!task.projectId) return;
  const fullPrompt = tasksView
    .saveNow()
    .then(() => api.call('tasks.markdown', { id: task.id }))
    .then(({ markdown }) => taskPrompt(task, markdown))
    // The short prompt stays; the user can add to it.
    .catch(() => undefined);
  showRuns({
    start: {
      projectId: task.projectId,
      task: {
        id: task.id,
        key: task.key,
        title: task.title,
        projectId: task.projectId,
      },
      prompt: taskPrompt(task),
      fullPrompt,
    },
  });
}

// ── Chat ───────────────────────────────────────────────────────────────────

const chat = createChatSwitch({
  root: $('#chat'),
  main: mainArea,
  button: chatButton,
  api,
  shortcuts,
  open: openItem,
  showPages: () => showPages(),
  beforeShow: () => commentsPanel.hide(),
  connected: () => shell.connected,
  editors: () => [shell.current?.editor, chips.descriptionEditor],
  currentPage: () => shell.current?.id,
  run,
  onError: showError,
});
const hideChat = () => chat.hide();

// ── Browser ────────────────────────────────────────────────────────────────

/** Web tabs; the page stays open behind. */
const browserSwitch = createMainView({
  name: 'browser',
  main: mainArea,
  button: $<HTMLButtonElement>('#open-browser'),
  view: createBrowserView({
    root: $('#browser'),
    api,
    clip: {
      pages: () => shell.pages,
      currentPage: () => shell.current?.id,
      project: () => shell.selectedProject,
      onPageCreated: () => run(shell.refresh()),
      openPage: leaveForPage,
    },
    onError: showError,
  }),
  showPages: () => showPages(),
  beforeShow: () => commentsPanel.hide(),
  run,
});
const hideBrowser = () => browserSwitch.hide();
