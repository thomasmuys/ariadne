import { didAction } from './tips/actions.ts';
import { withLocalTitle } from './page-sidebar.ts';
import {
  commandHits,
  commandQuery,
  createPalette,
  type PaletteHit,
  MAX_SITE_HITS,
  pageHit,
  recentPages,
  siteHit,
  withCommandHits,
  withTaskHits,
} from './palette.ts';
import { $, isMac, onCommandKey, type Shell } from './shell.ts';

/**
 * The search palette (Ctrl K): pages by words and meaning, tasks, and the
 * window's commands (only those after `>`). Opens from the sidebar's Search
 * row or the shortcut.
 */
export function createSearchPalette(
  shell: Shell,
  searchButton: HTMLButtonElement,
): ReturnType<typeof createPalette> {
  const { api, commands } = shell;
  const mac = isMac();
  const palette = createPalette({
    root: $('#palette'),
    input: $<HTMLInputElement>('#palette-input'),
    list: $<HTMLUListElement>('#palette-results'),
    search: async (query) => {
      const only = commandQuery(query);
      if (only !== undefined) return commandHits(only, commands.list(), mac);
      // One failing list must not hide the others.
      const [found, tasks, sites] = await Promise.allSettled([
        api.call('pages.search', { query }),
        api.call('tasks.list'),
        api.call('browserHistory.suggest', { query, limit: MAX_SITE_HITS }),
      ]);
      if (found.status === 'rejected' && tasks.status === 'rejected') {
        throw found.reason;
      }
      for (const failed of [found, tasks, sites]) {
        if (failed.status === 'rejected') shell.showError(failed.reason);
      }
      const hits = withTaskHits(
        query,
        tasks.status === 'fulfilled' ? tasks.value : [],
        found.status === 'fulfilled' ? found.value.map(pageHit) : [],
      );
      const siteHits =
        sites.status === 'fulfilled' ? sites.value.map(siteHit) : [];
      return withCommandHits(
        query,
        commands.list(),
        [...hits, ...siteHits],
        mac,
      );
    },
    related: (query) => api.call('search.meaning', { query }),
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
