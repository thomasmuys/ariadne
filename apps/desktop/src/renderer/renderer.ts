import { createPageEditor, pageBodyLabel, fromBase64 } from '@ariadne/editor';
import { timeOpen } from './diagnostics/slow-window.ts';
import { watchWindow } from './diagnostics/watch-window.ts';
import * as Y from 'yjs';
import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';
import { openPageContext } from './ai-page-context.ts';
import { createCommentsPanel } from './comments/comments-panel.ts';
import { followConnectionNames } from './connection-names.ts';
import { followIdentities } from './identities/identity-setup.ts';
import { followLinkNames } from './databases/shell-links.ts';
import { createConnectLoads } from './connect-loads.ts';
import {
  createChatSwitch,
  type ItemTarget,
} from './conversations/chat-switch.ts';
import { createDailyNotes } from './daily-notes.ts';
import { closeMenusOnLeave, createEditorTools } from './editor-tools.ts';
import { createHistorySwitch } from './history-switch.ts';
import { createCalendarSwitch } from './calendar-view/calendar-switch.ts';
import { createMailSwitch, isMailTarget } from './mail/mail-switch.ts';
import { createPageLinks } from './page-links.ts';
import { createBacklinks } from './backlinks/backlinks.ts';
import { createPageSessions } from './page-sessions.ts';
import { createPageSidebar } from './page-tree/page-sidebar.ts';
import { createNotice } from './notice.ts';
import { createCommandRegistry } from './commands/registry.ts';
import { createMainViews, type MainViewLinks } from './main-view.ts';
import { createHomeView, HOME_VIEW, opensHome } from './home/home-view.ts';
import { addWindowCommands } from './window-commands.ts';
import { createAgentRuns } from './runs/agent-runs.ts';
import { createAppHistory } from './app-history/app-history.ts';
import { openRemindedTasks } from './tasks/task-reminder.ts';
import { createImprove } from './improve/improve-dialog.ts';
import {
  $,
  onCommandKey,
  FROM_HOST,
  PROJECT_KEY,
  type Shell,
} from './shell.ts';
import { createSearchPalette } from './search-palette.ts';
import { createShortcuts } from './shortcuts.ts';
import { createAppRail } from './rail/app-rail.ts';
import { addSettings } from './settings/settings-view.ts';
import { SETTINGS_SECTIONS } from './settings/sections.ts';
import { createSidebarProjects } from './sidebar-projects.ts';
import {
  anyProjects,
  inArchivedProject,
  outsideArchived,
} from './archived-projects.ts';
import { createTaskChips } from './tasks/task-chips.ts';
import { showTimerInTitle } from './time/timer-title.ts';
import { createTasksView } from './tasks/tasks-view.ts';
import { mountViewPlugins } from './views.ts';
import { latestAnswer } from './latest-answer.ts';
import { createStartQueue } from './start-queue.ts';

declare global {
  interface Window {
    ariadne: AriadneBridge;
  }
}

// The main window: makes its parts (each in its own module), shares `shell`, switches views.
const { api, ...start } = createStartQueue(window.ariadne);
watchWindow(api);
const { showNotice, showError, run } = createNotice($('#notice'));
const titleInput = $<HTMLTextAreaElement>('#page-title');
const editorElement = $('#editor');
const searchButton = $<HTMLButtonElement>('#open-search');
const tasksButton = $<HTMLButtonElement>('#open-tasks');
const mainArea = $('main');
const commentsButton = $<HTMLButtonElement>('#open-comments');

let everConnected = false;

const shell: Shell = {
  api,
  commands: createCommandRegistry(onCommandKey),
  pages: [],
  projects: [],
  archivedProjects: [],
  selectedProject: localStorage.getItem(PROJECT_KEY) ?? undefined,
  connected: false,
  current: undefined,
  unsaved: new Set(),
  pendingRenames: new Map(),
  focusedId: undefined,
  opening: 0,
  opens: latestAnswer(),
  renames: latestAnswer(),
  taskList: [],
  tasksReady: false,
  dailyNotes: [],
  pagesById: new Map(),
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
  loadBacklinks: () => backlinks.load(),
  showPages,
  showTasks,
  leaveForPage,
  openVersion: (id, versionId) => historyView.openVersion(id, versionId),
  showView: (name) => views.show(name),
  loadTasks: () => chips.loadTasks(),
  takeTasks: (changed) => chips.takeChanged(changed),
  renderDaily: () => daily.render(),
  renderPageProject: () => projects.renderPageProject(),
  renderHome: () => {
    projects.renderHome();
    homeSwitch.view.render();
    views.dataChanged();
  },
};

// ── Host connection ────────────────────────────────────────────────────────

const rail = createAppRail(shell, (id) => openSettings(id));

function showHostState(state: HostConnectionState): void {
  rail.showHostState(state);
  const wasConnected = shell.connected;
  const connected = state.status === 'connected';
  shell.connected = connected;
  sidebar.setConnected(connected);
  for (const row of ['search', 'tasks', 'today', 'history', 'comments'])
    $<HTMLButtonElement>(`#open-${row}`).disabled = !connected;
  for (const part of [views, chat, mail, projects, tasksView])
    part.setConnected(connected);
  if (!connected) connectLoads.disconnected();
  if (connected && !wasConnected) {
    // First connection, or back after a host restart: retry saves, refresh.
    const reconnected = everConnected;
    everConnected = true;
    if (opensHome(!reconnected, mainArea.dataset.view)) homeSwitch.show();
    connectLoads.connected(reconnected);
  }
}

const connectLoads = createConnectLoads({
  saveAll,
  loadProjects: () => projects.loadProjects(),
  loadPages: () => sidebar.refresh(),
  loadShortcuts: () => shortcuts.refresh(),
  loadTasks: () => chips.loadTasks(),
  catchUp: () =>
    Promise.all([
      catchUp(),
      tasksView.catchUp(),
      views.catchUp(),
      projects.catchUpHome(),
    ]),
  refreshShown: async () => {
    if (tasksView.visible) await tasksView.refresh();
  },
  showError,
});

followConnectionNames(api, showError);
followIdentities(api, showError);
followLinkNames(shell);

// ── Changes made elsewhere ─────────────────────────────────────────────────

api.onHostEvent((event) => {
  if (event.event === 'tasks.changed') {
    // Task chips show each task's current title and status.
    chips.tasksChanged(event.data);
    return;
  }
  if (event.event === 'comments.changed') {
    commentsPanel.refresh(event.data.pageId);
    return;
  }
  if (event.event === 'pages.changed') {
    sidebar.pagesChanged(event.data);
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
      ...fileOptions,
      ...links.editorOptions,
      openPage: (target) => {
        shell.focusedId = target;
        run(sessions.openPage(target));
      },
      ...chips.chipOptions,
      ...chat.editorOptions,
      ...mail.editorOptions,
      ...chips.pageOptions,
      ...sidebar.editorOptions,
      slashMenu,
      askEmbedUrl: (kind) => askEmbedUrl(editor, kind),
      openThreads: (ids) => commentsPanel.showThreads(ids),
      label: () => pageBodyLabel(titleInput.value),
    });
    chips.watchPageSelection(editor);
    outline.watch(editor);
    editor.on('update', () => commentsPanel.passagesChanged());
    return editor;
  },
  onOpened: (id) => {
    commentsPanel.setPage(id);
    pageStar.show(id);
    shortcuts.setCurrent({ kind: 'page', id });
    shortcuts.opened({ kind: 'page', id });
    appHistory.track();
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
    chips.hideFormatBar();
    commentsPanel.setPage(undefined);
    backlinks.clear();
    daily.hide();
  },
  catchUp,
  onTitleTyped: () => shortcuts.render(),
  onTitleStored: () => shortcuts.changed(),
});

const sidebar = createPageSidebar(shell, {
  onPagesChanged: start.openOn(() => shortcuts.changed()),
  onTasksRestored: () => tasksView.refresh(),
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
const viewLinks: Omit<MainViewLinks, 'openSettings'> = {
  openRun: (id) => agentRuns.show({ run: id }),
  openConversation: (id) => chat.links.chipOptions.openConversation(id),
};
createSearchPalette(shell, [searchButton, rail.titleBar.search], {
  openMail: (id) => mail.open(id),
  shortcuts: () => shortcuts,
  openRun: viewLinks.openRun,
  descriptionEditor: () => chips.descriptionEditor,
  openConversation: (id, messageId) => chat.show({ id, messageId }),
  sharedFolder: (id) => projects.sharedFolders.get(id), // read once projects exist
});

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
  if (commentsPanel.visible || mainArea.dataset.view === undefined)
    commentsPanel.toggle();
});

// ── Files, slash menu and embeds ───────────────────────────────────────────

const { fileOptions, slashMenu, embedPrompt, askEmbedUrl, outline } =
  createEditorTools(shell);

// ── Links ──────────────────────────────────────────────────────────────────

const links = createPageLinks(shell, {
  conversations: () => chat.links.list(),
  mail: () => mail.links.list(),
  openRun: (id) => viewLinks.openRun(id),
});
const backlinks = createBacklinks(shell);

// ── Favourites and recent ──────────────────────────────────────────────────

const shortcuts = createShortcuts({
  root: $('#shortcuts'),
  api,
  open: openItem,
  onChange: (lists) => homeSwitch.view.setRecent(lists.recent),
  localTitle: (target) =>
    target.kind === 'page' ? shell.pendingRenames.get(target.id) : undefined,
  pageIcon: (id) => shell.pagesById.get(id)?.icon ?? '',
  onError: showError,
});
const pageStar = shortcuts.starButton('page');
$('#save-state').after(pageStar.element);

// ── Task chips ─────────────────────────────────────────────────────────────

const chips = createTaskChips(shell, {
  openTask: (id) => showTasks(id),
  startComment: () => commentsPanel.startComment(),
});

closeMenusOnLeave(shell, editorElement, [
  links.linkMenu,
  chips.taskMenu,
  slashMenu,
]);

// ── Tasks ──────────────────────────────────────────────────────────────────

const tasksView = createTasksView({
  root: $('#tasks'),
  api,
  onError: showError,
  openPage: (id) => leaveForPage(id),
  // The view's copy is newer than any list still on its way.
  onTasks: (list) => chips.takeTasks(list),
  mountEditor: (element, doc, label, role) =>
    chips.mountDescription(element, doc, label, {
      ...role,
      ...fileOptions,
      previewLink: links.previewLink,
      ...chat.editorOptions,
      ...mail.editorOptions,
    }),
  starButton: shortcuts.starButton('task'),
  onTasksChanged: () => shortcuts.changed(),
  trash: { notify: showNotice, changed: () => run(sidebar.refreshTrash()) },
  onTaskShown: (id) => {
    appHistory.taskShown(id);
    chips.taskShown(id);
    shortcuts.setCurrent(id ? { kind: 'task', id } : undefined);
    if (id) shortcuts.opened({ kind: 'task', id });
  },
  projects: () => shell.projects,
  archivedProjects: () => shell.archivedProjects,
  startRun: (task) => agentRuns.startFor(task),
  openRun: (id) => agentRuns.show({ run: id }),
});
tasksView.setProject(shell.selectedProject);

/** Opens a page, task, conversation, mail, run or project, or a web link where Settings › Browser says. */
function openItem(target: ItemTarget | { kind: 'run'; id: string }) {
  if (target.kind === 'project') return projects.openHome(target.id);
  if (target.kind === 'run') return agentRuns.show({ run: target.id });
  if (isMailTarget(target)) return mail.openTarget(target);
  if (target.kind === 'task') return showTasks(target.id);
  if (target.kind === 'conversation') return chat.show(target.id);
  if (target.kind === 'web') return run(api.openWebLink(target.url));
  leaveForPage(target.id);
}

/**
 * Shows the task list in place of the page, or one task when `taskId` is
 * given (its title or comment box focused for `focus`); the page stays open.
 */
function showTasks(taskId?: string, focus?: 'title' | 'comment'): void {
  historyView.hide();
  views.hideAll();
  projects.hideProjects();
  commentsPanel.hide();
  projects.hideHome();
  appHistory.taskShown(taskId);
  mainArea.dataset.view = 'tasks';
  tasksButton.setAttribute('aria-pressed', 'true');
  if (!taskId) shortcuts.setCurrent(undefined);
  run(timeOpen('Tasks', 'tasks', () => tasksView.show(taskId, focus)));
}

/**
 * Leaves the task view for the pages: `next`, or the page left open behind them.
 */
function showPages(next?: string): void {
  historyView.hide();
  projects.hideProjects();
  projects.hideHome();
  views.hideAll();
  if (!tasksView.visible) return;
  // The task view's changes don't come back as events; chips and daily lists need them.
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

const historyView = createHistorySwitch(shell, {
  pageTitle: links.pageTitle,
  saveNow: () => sessions.saveNow(),
  hideComments: () => commentsPanel.hide(),
});

// ── Daily notes and projects ───────────────────────────────────────────────

const daily = createDailyNotes(shell);

const improve = createImprove({
  api,
  openRun: (started) => agentRuns.show({ run: started.id }),
  changed: () => projects.renderHome(),
  commands: shell.commands,
  connected: () => shell.connected,
});

const projects = createSidebarProjects(shell, {
  tasksView,
  movePage: (id, target) => sidebar.movePage(id, target),
  hideComments: () => commentsPanel.hide(),
  projectChanged: () => chat.projectChanged(),
  switched: () => agentRuns.view.setProject(),
  changedElsewhere: () => agentRuns.view.projectsChanged(),
  runs: {
    start: (projectId, prompt = '') =>
      agentRuns.show({ start: { projectId, prompt } }),
    open: (id) => agentRuns.show({ run: id }),
    showAll: () => agentRuns.show(),
  },
  improve,
  openSettings: (target) => openSettings(target),
  rewrite: chips.rewrite,
});
const appHistory = createAppHistory({ shell, main: mainArea, projects });

// ── Views in the page's place ──────────────────────────────────────────────

const views = createMainViews({
  main: mainArea,
  nav: $('.sidebar-nav'),
  showPages: () => showPages(),
  beforeShow: () => commentsPanel.hide(),
  connected: () => shell.connected,
  run,
  commands: shell.commands,
});

// A web link opened from this window's pages, tasks, mail or the assistant went to a tab.
api.onShowBrowser(() => views.show('browser'));

// ── Home ───────────────────────────────────────────────────────────────────

const homeSwitch = views.add(
  HOME_VIEW,
  (root) =>
    createHomeView({
      root,
      api: { ...api, call: start.later },
      tasks: () => outsideArchived(shell.taskList, shell.archivedProjects),
      leftOut: (item) => inArchivedProject(shell, item),
      projects: () => shell.projects,
      tasksReady: () => shell.tasksReady,
      loadTasks: () => chips.loadTasks(),
      takeTasks: shell.takeTasks,
      open: openItem,
      openTasks: () => showTasks(),
      openRun: (id) => agentRuns.show({ run: id }),
      showRuns: () => agentRuns.show(),
      openToday: () => shell.commands.run('today.open'),
      editProjects: () => projects.showProjects(),
      openMail: (id) => mail.open(id),
      addCalendar: () => openSettings('calendars'),
      onError: showError,
    }),
  { row: rail.home, keepOpen: true },
);

const openSettings = addSettings({
  views,
  sections: [...SETTINGS_SECTIONS, projects.settingsSection, rail.aboutSection],
  button: rail.settings,
  onNeeds: rail.showNeeds,
  api,
  commands: shell.commands,
  connected: () => shell.connected,
  onError: showError,
});

// ── Agent runs ─────────────────────────────────────────────────────────────

const agentRuns = createAgentRuns({
  shell,
  views,
  editProjects: () => projects.openSettings(undefined, 'folders'),
  openSettings,
  openTask: (id) => showTasks(id),
  improve: () => improve.open(),
  saveTasks: () => tasksView.saveNow(),
  onNotice: showNotice,
  recent: shortcuts.follow('run', () => shell.current?.id),
  instructions: projects.instructions,
  onError: showError,
});
addWindowCommands(shell, {
  toggleAssistant: () => chat.toggle(),
  showTasks,
  showRuns: (target) => agentRuns.show(target),
  openTask: () => tasksView.openId,
  tasks: tasksView,
});
openRemindedTasks(api, (id) => showTasks(id));

// ── Assistant ──────────────────────────────────────────────────────────────

const chat = createChatSwitch({
  views,
  api,
  shortcuts,
  open: openItem,
  editors: () => [shell.current?.editor, chips.descriptionEditor],
  panelRoot: $('#ai-panel'),
  // Every view shown in the page's place names itself in `data-view`.
  pageInFront: () =>
    mainArea.dataset.view === undefined
      ? openPageContext(shell, titleInput.value)
      : undefined,
  beforeSend: () => sessions.saveNow(),
  connected: () => shell.connected,
  projects: () => anyProjects(shell),
  openSettings,
  shell,
  run,
  onError: showError,
});

// ── Mail ───────────────────────────────────────────────────────────────────

const mail = createMailSwitch({
  views,
  shell,
  editors: () => [shell.current?.editor, chips.descriptionEditor],
  recent: shortcuts.follow('mail', () => shell.current?.id),
});

createCalendarSwitch({ views, shell });
// Views that need only the shell, and links to the others.
mountViewPlugins(views, shell, { ...viewLinks, openSettings });
