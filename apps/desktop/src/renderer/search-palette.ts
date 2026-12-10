import { withLocalTitle } from './page-sidebar.ts';
import {
  createPalette,
  pageHit,
  recentPages,
  withTaskHits,
} from './palette.ts';
import { $, commandKey, type Shell } from './shell.ts';

/**
 * The search palette (Ctrl K): pages by words and meaning, and tasks. Opens
 * from the sidebar's Search row or the shortcut.
 */
export function createSearchPalette(
  shell: Shell,
  searchButton: HTMLButtonElement,
): ReturnType<typeof createPalette> {
  const { api } = shell;
  const palette = createPalette({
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
        if (failed.status === 'rejected') shell.showError(failed.reason);
      }
      return withTaskHits(
        query,
        tasks.status === 'fulfilled' ? tasks.value : [],
        found.status === 'fulfilled' ? found.value.map(pageHit) : [],
      );
    },
    related: (query) => api.call('search.meaning', { query }),
    recent: () => recentPages(shell.pages.map((p) => withLocalTitle(shell, p))),
    open: (hit) => {
      if (hit.kind === 'task') {
        shell.showTasks(hit.id);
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
  document.addEventListener('keydown', (event) => {
    if (
      commandKey(event) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'k'
    ) {
      event.preventDefault();
      openSearch();
    }
  });
  return palette;
}
