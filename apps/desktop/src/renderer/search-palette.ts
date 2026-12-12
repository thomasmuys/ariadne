import {
  MAX_NARROWED_HITS,
  type Project,
  type SharedFolderState,
} from '@ariadne/contracts';
import type { BrowserState } from '../browser-tabs/browser-state.ts';
import {
  findTabs,
  MAX_TAB_HITS,
  watchOpenTabs,
  withTabHits,
} from './browser/tab-hits.ts';
import { tabSoundCommands } from './browser/tab-sound.ts';
import {
  anyProject,
  inArchivedProject,
  outsideArchived,
} from './archived-projects.ts';
import type { CalendarView } from './calendar-view/calendar-view.ts';
import { joinCall } from './calendars/event-details.ts';
import type { Command } from './commands/registry.ts';
import { currentView } from './current-view.ts';
import { didAction } from './tips/actions.ts';
import { MAX_FILE_HITS, queueFileSearch, wantsFiles } from './palette-files.ts';
import { hostSpan, searchEventHits, searchHost } from './palette-sources.ts';
import { recentHits, startOrder, suggestedHits } from './palette-start.ts';
import { withLocalTitle } from './page-tree/local-title.ts';
import {
  commandHits,
  commandQuery,
  createPalette,
  MAX_HITS,
  type PaletteHit,
  recentPages,
  withCommandHits,
} from './palette.ts';
import {
  createFilterBar,
  type FilteredQuery,
} from './search-filters/filter-bar.ts';
import {
  hasFilters,
  narrowedEmptyText,
} from './search-filters/filter-words.ts';
import type { SearchFilters } from './search-filters/read-search-filters.ts';
import type { ShortcutsView } from './shortcuts.ts';
import { $, isMac, onCommandKey, type Shell } from './shell.ts';

export interface SearchPaletteOptions {
  openEvent: CalendarView['openEvent'];
  /** Shows a message in Mail. */
  openMail(id: number): void;
  /** Shows a chat conversation in the Assistant, at a message when given. */
  openConversation(id: string, messageId?: number): void;
  /**
   * The sidebar's Recent and the item marked open, made after the palette:
   * asked for only once it opens.
   */
  shortcuts(): Pick<ShortcutsView, 'recent' | 'current'>;
  /** Shows an agent run in Agent runs. */
  openRun(id: string): void;
  /**
   * A project's shared folder as the window last heard of it, searched
   * like a linked folder; undefined while unknown.
   */
  sharedFolder(projectId: string): SharedFolderState | undefined;
}

/** The command that opens search narrowed to mail (`/` in Mail). */
export const SEARCH_MAIL = 'search.mail';

/**
 * Views where the item marked open is the one in front, by the kind of
 * item each shows; in any other, the page behind is still marked open.
 */
const SHOWS_ITEM = new Map([
  ['page', 'page'],
  ['tasks', 'task'],
  ['chat', 'conversation'],
  ['mail', 'mail'],
  ['runs', 'run'],
]);

/**
 * The search palette (Ctrl K): pages by words and meaning, tasks, chat
 * conversations, agent runs, mail, calendar events, the window's open tabs, sites, lines
 * inside a project's linked files, and the window's commands (only those
 * after `>`). Chips under the box, or
 * `page:`, `#Project`, `after:` and `before:` typed in it, narrow the
 * search to one kind, one project or a span of days. Opens from the
 * sidebar's Search row, the title bar's search box (`searchButtons`) or
 * the shortcut.
 */
export function createSearchPalette(
  shell: Shell,
  searchButtons: readonly HTMLButtonElement[],
  options: SearchPaletteOptions,
): ReturnType<typeof createPalette> {
  const { api, commands } = shell;
  const mac = isMac();
  const searchFiles = queueFileSearch(({ projectId, query }) =>
    api.call('projectFiles.searchText', { projectId, query }),
  );
  const openTabs = watchOpenTabs(api);
  const act = (action: Parameters<typeof api.browserAction>[0]) =>
    void api.browserAction(action).catch(shell.showError);
  commands.addSource(() => tabSoundCommands(openTabs(), act));
  const input = $<HTMLInputElement>('#palette-input');
  const filters = createFilterBar({
    input,
    projects: () => shell.projects,
    onChange: () => input.dispatchEvent(new Event('input')),
  });
  input.after(filters.element);
  /** The project whose files a query looks in: its own, or the chosen one. */
  const filesProject = ({ filters: { project } }: FilteredQuery) =>
    anyProject(shell, project?.id ?? shell.selectedProject);
  /**
   * Whether a project has files to search: linked folders, or a shared
   * folder (asked about while the window hasn't heard whether it has one).
   */
  const hasFiles = (project: Project | undefined, unknown: boolean) => {
    if (!project) return false;
    if (project.folders.length > 0) return true;
    const shared = options.sharedFolder(project.id);
    return shared ? shared.state === 'ready' : unknown;
  };
  const palette = createPalette({
    root: $('#palette'),
    input,
    list: $<HTMLUListElement>('#palette-results'),
    filters,
    search: async (query) => {
      const only = commandQuery(query.words);
      if (only !== undefined) return commandHits(only, commands.list(), mac);
      const found = await searchWithTabs(
        api,
        query,
        tabHits(openTabs(), query),
        shell.showError,
      );
      if (hasFilters(query.filters)) return found;
      return withCommandHits(query.words, commands.list(), found, mac);
    },
    related: ({ words, filters: { kind, project, ...days } }) => {
      if (kind !== undefined && kind !== 'page' && kind !== 'task') return;
      return api.call('search.meaning', {
        query: words,
        ...(kind ? { kind, limit: MAX_NARROWED_HITS } : {}),
        ...(project ? { projectId: project.id } : {}),
        ...hostSpan(days),
      });
    },
    files: (query) => {
      const { kind, after, before } = query.filters;
      // Lines have no date: a date filter leaves them out.
      if ((kind && kind !== 'file') || after || before) return undefined;
      // Only one project's folders; All projects looks in none.
      const project = filesProject(query);
      if (!project || !hasFiles(project, true) || !wantsFiles(query.words))
        return undefined;
      const most = kind ? MAX_NARROWED_HITS : MAX_FILE_HITS;
      return searchFiles({ projectId: project.id, query: query.words, most });
    },
    emptyText: (query) =>
      narrowedEmptyText(query, {
        hasFolders: hasFiles(filesProject(query), false),
      }) ?? tabsEmptyText(openTabs(), query, mac),
    most: ({ filters }) => (hasFilters(filters) ? MAX_NARROWED_HITS : MAX_HITS),
    start: () => startHits(shell, options, mac),
    pageIcon: (id) => shell.pagesById.get(id)?.icon ?? '',
    events: (query) => searchEventHits(api, query),
    join: (event) => joinCall(api, event, shell.showError),
    open: (hit) => openHit(shell, options, hit, openTabs()),
    onError: shell.showError,
  });

  function openSearch(filters?: SearchFilters): void {
    if (!shell.connected) return;
    // Send typed text first, so search sees the latest words.
    void shell.saveAll();
    palette.show(filters);
  }

  api.onHostEvent(({ event }) => {
    if (event === 'calendars.changed') palette.refreshEvents();
  });
  // Nothing can be found while the host is away.
  api.onHostState((state) => {
    if (state.status !== 'connected') palette.hide();
  });
  for (const button of searchButtons) {
    button.addEventListener('click', () => openSearch());
  }
  onCommandKey('k', () => {
    didAction('key:search');
    openSearch();
  });
  commands.add(searchMailCommand(shell, openSearch));
  return { ...palette, show: openSearch };
}

/** Search mail, which `/` in Mail runs: the palette with Mail chosen. */
function searchMailCommand(
  shell: Shell,
  openSearch: (filters: SearchFilters) => void,
): Command {
  return {
    id: SEARCH_MAIL,
    title: 'Search mail',
    letter: '/',
    keywords: ['find', 'message', 'inbox', 'email'],
    enabled: () => shell.connected,
    run: () => openSearch({ kind: 'mail' }),
  };
}

/**
 * What the palette lists before anything is typed: the items opened
 * lately (then pages edited lately), less the one in front and those of
 * archived projects, and the actions worth doing where the user is.
 */
function startHits(
  shell: Shell,
  options: SearchPaletteOptions,
  mac: boolean,
): PaletteHit[] {
  const view = currentView();
  const shortcuts = options.shortcuts();
  const marked = shortcuts.current();
  const now = SHOWS_ITEM.get(view) === marked?.kind ? marked : undefined;
  const front = (item: { kind: string; id: string }) =>
    item.kind === now?.kind && item.id === now.id;
  const recent = recentHits({
    opened: shortcuts.recent(),
    edited: recentPages(
      outsideArchived(shell.pages, shell.archivedProjects).map((p) =>
        withLocalTitle(shell, p),
      ),
    ),
    skip: (item) => front(item) || inArchivedProject(shell, item),
  });
  const suggested = suggestedHits(
    {
      view,
      hasPage: shell.current !== undefined,
      project: anyProject(shell, shell.selectedProject)?.name,
      // The assistant panel beside the page sets this while it shows.
      assistantOpen: document.body.classList.contains('ai-open'),
    },
    shell.commands.list(),
    mac,
  );
  return startOrder(recent, suggested);
}

/** Opens a bookmark or visited page in a new tab, in the profile it was visited in. */
function openSite(shell: Shell, hit: PaletteHit): void {
  if (!hit.url) return;
  const { url, profile } = hit;
  shell.api
    .browserAction({ type: 'open', text: url, ...(profile ? { profile } : {}) })
    .then(() => shell.showView('browser'))
    .catch(shell.showError);
}

/**
 * The open tabs `query` finds: up to a few among the other kinds, more when
 * narrowed to tabs, none when narrowed to another kind, a project or days.
 */
function tabHits(
  state: BrowserState | undefined,
  { words, filters }: FilteredQuery,
): PaletteHit[] {
  const { kind, project, after, before } = filters;
  if ((kind && kind !== 'tab') || project || after || before) return [];
  return findTabs(state, words, kind ? MAX_NARROWED_HITS : MAX_TAB_HITS);
}

/**
 * What a search narrowed to tabs says when it finds none because of a date
 * or because the window has none open.
 */
function tabsEmptyText(
  state: BrowserState | undefined,
  { filters }: FilteredQuery,
  mac: boolean,
): string | undefined {
  if (filters.kind !== 'tab') return;
  if (filters.after || filters.before)
    return 'Open tabs have no date. Remove the date filter to find them.';
  if (state?.tabs.some((tab) => tab.url)) return;
  return `No tabs are open in the Browser. Open one there with ${mac ? '⌘T' : 'Ctrl+T'}.`;
}

/**
 * Shows open tab `id` in the Browser, with the keyboard in its page. The
 * Browser shows first, so main knows where the page goes when it focuses it.
 */
function showTab(
  shell: Shell,
  id: string,
  tabs: BrowserState | undefined,
): void {
  // Rows stay as listed while search is open; the tab may have closed since.
  if (!tabs?.tabs.some((tab) => tab.id === id)) {
    shell.showError(new Error('That tab was closed.'));
    return;
  }
  shell.showView('browser');
  shell.api.browserAction({ type: 'show', id }).catch(shell.showError);
}

/** Opens what a row stands for, where it lives. */
function openHit(
  shell: Shell,
  options: SearchPaletteOptions,
  hit: PaletteHit,
  tabs: BrowserState | undefined,
): void {
  const { api, commands } = shell;
  const { openMail, openConversation, openRun } = options;
  switch (hit.kind) {
    case 'command':
      commands.run(hit.id);
      return;
    case 'task':
      shell.showTasks(hit.id);
      return;
    case 'site':
      openSite(shell, hit);
      return;
    case 'tab':
      showTab(shell, hit.id, tabs);
      return;
    case 'file':
      if (hit.path)
        void api
          .openProjectFile({ path: hit.path, show: false })
          .catch(shell.showError);
      return;
    case 'event':
      if (hit.event) options.openEvent(hit.event);
      return;
    case 'mail':
      openMail(Number(hit.id));
      return;
    case 'chat':
      openConversation(hit.id, hit.messageId);
      return;
    case 'run':
      openRun(hit.id);
      return;
    case 'page':
      shell.focusedId = hit.id;
      shell.showPages(hit.id);
      shell.run(
        shell
          .openPage(hit.id)
          .then(() => shell.current?.editor.commands.focus('end')),
      );
  }
}

/**
 * What the host finds, with the window's open tabs among it. Tabs need no
 * host: when every host search fails they still show, and the failure is
 * reported; it fails only when there are no tabs to show either.
 */
async function searchWithTabs(
  api: Shell['api'],
  query: FilteredQuery,
  tabs: PaletteHit[],
  onError: (error: unknown) => void,
): Promise<PaletteHit[]> {
  try {
    return withTabHits(await searchHost(api, query, onError), tabs);
  } catch (error) {
    if (tabs.length === 0) throw error;
    onError(error);
    return tabs;
  }
}
