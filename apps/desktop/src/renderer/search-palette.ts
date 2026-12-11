import { didAction } from './tips/actions.ts';
import { createFileSearch, wantsFiles } from './palette-files.ts';
import { withLocalTitle } from './page-sidebar.ts';
import {
  commandHits,
  commandQuery,
  createPalette,
  type PaletteHit,
  mailHit,
  MAX_MAIL_HITS,
  MAX_SITE_HITS,
  MAX_TASK_HITS,
  pageHit,
  recentPages,
  siteHit,
  withCommandHits,
  withTaskHits,
} from './palette.ts';
import { $, isMac, onCommandKey, type Shell } from './shell.ts';

/**
 * The search palette (Ctrl K): pages by words and meaning, tasks, mail,
 * sites, lines inside the chosen project's linked files, and the window's
 * commands (only those after `>`). Opens from the
 * sidebar's Search row or the shortcut; `openMail` shows a message in Mail.
 */
export function createSearchPalette(
  shell: Shell,
  searchButton: HTMLButtonElement,
  openMail: (id: number) => void,
): ReturnType<typeof createPalette> {
  const { api, commands } = shell;
  const mac = isMac();
  const searchFiles = createFileSearch(({ projectId, query }) =>
    api.call('projectFiles.searchText', { projectId, query }),
  );
  const palette = createPalette({
    root: $('#palette'),
    input: $<HTMLInputElement>('#palette-input'),
    list: $<HTMLUListElement>('#palette-results'),
    search: async (query) => {
      const only = commandQuery(query);
      if (only !== undefined) return commandHits(only, commands.list(), mac);
      // One failing list must not hide the others.
      const [found, tasks, sites, mail] = await Promise.allSettled([
        api.call('pages.search', { query }),
        api.call('tasks.search', { query, limit: MAX_TASK_HITS }),
        api.call('browserHistory.suggest', { query, limit: MAX_SITE_HITS }),
        api.call('mail.search', { query, limit: MAX_MAIL_HITS }),
      ]);
      if (found.status === 'rejected' && tasks.status === 'rejected') {
        throw found.reason;
      }
      for (const failed of [found, tasks, sites, mail]) {
        if (failed.status === 'rejected') shell.showError(failed.reason);
      }
      const mailHits =
        mail.status === 'fulfilled' ? mail.value.map(mailHit) : [];
      const hits = withTaskHits(
        tasks.status === 'fulfilled' ? tasks.value : [],
        found.status === 'fulfilled' ? found.value.map(pageHit) : [],
      );
      const siteHits =
        sites.status === 'fulfilled' ? sites.value.map(siteHit) : [];
      return withCommandHits(
        query,
        commands.list(),
        [...hits, ...mailHits, ...siteHits],
        mac,
      );
    },
    related: (query) => api.call('search.meaning', { query }),
    files: (query) => {
      // Only the chosen project's folders; All projects looks in none.
      const project = shell.projects.find(
        (p) => p.id === shell.selectedProject,
      );
      if (!project?.folders.length || !wantsFiles(query)) return undefined;
      return searchFiles({ projectId: project.id, query });
    },
    recent: () => recentPages(shell.pages.map((p) => withLocalTitle(shell, p))),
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

  function openSearch(): void {
    if (!shell.connected) return;
    // Send typed text first, so search sees the latest words.
    void shell.saveAll();
    palette.show();
  }

  // Nothing can be found while the host is away.
  api.onHostState((state) => {
    if (state.status !== 'connected') palette.hide();
  });
  searchButton.addEventListener('click', openSearch);
  onCommandKey('k', () => {
    didAction('key:search');
    openSearch();
  });
  return palette;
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
