import { MAX_NARROWED_HITS } from '@ariadne/contracts';
import {
  anyProject,
  inArchivedProject,
  outsideArchived,
} from './archived-projects.ts';
import type { Command } from './commands/registry.ts';
import { currentView } from './current-view.ts';
import { didAction } from './tips/actions.ts';
import { MAX_FILE_HITS, queueFileSearch, wantsFiles } from './palette-files.ts';
import { hostSpan, searchHost } from './palette-sources.ts';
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
}

/** The command that opens search narrowed to mail (`/` in Mail). */
export const SEARCH_MAIL = 'search.mail';

/** Views where the item marked open is the one in front. */
const SHOWS_ITEM = new Set(['page', 'tasks', 'chat']);

/**
 * The search palette (Ctrl K): pages by words and meaning, tasks, chat
 * conversations, agent runs, mail, sites, lines inside a project's linked files, and
 * the window's commands (only those after `>`). Chips under the box, or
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
  const { openMail, openConversation, openRun } = options;
  const mac = isMac();
  const searchFiles = queueFileSearch(({ projectId, query }) =>
    api.call('projectFiles.searchText', { projectId, query }),
  );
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
  const palette = createPalette({
    root: $('#palette'),
    input,
    list: $<HTMLUListElement>('#palette-results'),
    filters,
    search: async (query) => {
      const only = commandQuery(query.words);
      if (only !== undefined) return commandHits(only, commands.list(), mac);
      const found = await searchHost(api, query, shell.showError);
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
      if (!project?.folders.length || !wantsFiles(query.words))
        return undefined;
      const most = kind ? MAX_NARROWED_HITS : MAX_FILE_HITS;
      return searchFiles({ projectId: project.id, query: query.words, most });
    },
    emptyText: (query) =>
      narrowedEmptyText(query, {
        hasFolders: !!filesProject(query)?.folders.length,
      }),
    most: ({ filters }) => (hasFilters(filters) ? MAX_NARROWED_HITS : MAX_HITS),
    start: () => startHits(shell, options, mac),
    pageIcon: (id) => shell.pagesById.get(id)?.icon ?? '',
    open: (hit) => {
      if (hit.kind === 'command') {
        commands.run(hit.id);
        return;
      }
      if (hit.kind === 'task') {
        shell.showTasks(hit.id);
        return;
      }
      if (hit.kind === 'site') {
        openSite(shell, hit);
        return;
      }
      if (hit.kind === 'file') {
        if (hit.path)
          void api
            .openProjectFile({ path: hit.path, show: false })
            .catch(shell.showError);
        return;
      }
      if (hit.kind === 'mail') {
        openMail(Number(hit.id));
        return;
      }
      if (hit.kind === 'chat') {
        openConversation(hit.id, hit.messageId);
        return;
      }
      if (hit.kind === 'run') {
        openRun(hit.id);
        return;
      }
      shell.focusedId = hit.id;
      shell.showPages(hit.id);
      shell.run(
        shell
          .openPage(hit.id)
          .then(() => shell.current?.editor.commands.focus('end')),
      );
    },
    onError: shell.showError,
  });

  function openSearch(filters?: SearchFilters): void {
    if (!shell.connected) return;
    // Send typed text first, so search sees the latest words.
    void shell.saveAll();
    palette.show(filters);
  }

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
  return { show: openSearch, hide: palette.hide };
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
  const now = SHOWS_ITEM.has(view) ? shortcuts.current() : undefined;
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
