import type { FoundFile } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { fileRow, hintItem, placeItems, type FileActions } from './rows.ts';

/** How long typing must pause before the host is asked. */
export const SEARCH_PAUSE_MS = 150;

export interface FileSearchOptions {
  api: Pick<AriadneBridge, 'call'>;
  actions: FileActions;
  /** Called when the field goes from empty to filled, or back. */
  onActive(active: boolean): void;
}

export interface FileSearch {
  readonly field: HTMLInputElement;
  readonly results: HTMLUListElement;
  /** Searches another project's folders from now on, starting empty. */
  setProject(projectId: string): void;
  /** Searches again for what the field holds, if anything. */
  refresh(): void;
  /** Drops answers still on their way. */
  hide(): void;
}

/** Where a found file is: its folder inside the linked folder, if any. */
function placeOf(file: FoundFile): string | undefined {
  const cut = file.within.lastIndexOf('/');
  return cut > 0 ? file.within.slice(0, cut) : undefined;
}

/**
 * Finds files in a project's linked folders by name as the user types. Only
 * the newest search is drawn, and rows for files found again stay.
 */
export function createFileSearch({
  api,
  actions,
  onActive,
}: FileSearchOptions): FileSearch {
  const field = el('input', {
    type: 'search',
    className: 'field file-search',
    placeholder: 'Find a file by name',
  });
  field.setAttribute('aria-label', 'Find a file by name');
  const results = el('ul', { className: 'file-list file-results' });
  results.setAttribute('aria-label', 'Files found');
  results.hidden = true;
  let projectId = '';
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rows = new Map<string, HTMLLIElement>();

  function draw(query: string, files: FoundFile[], truncated: boolean): void {
    const next = new Map<string, HTMLLIElement>();
    for (const file of files) {
      const row =
        rows.get(file.path) ??
        fileRow({ ...file, detail: placeOf(file) }, actions);
      next.set(file.path, row);
    }
    rows = next;
    const hints = [];
    if (files.length === 0)
      hints.push(hintItem(`No file names have “${query}” in them.`));
    else if (truncated)
      hints.push(
        hintItem('Only the first matches show. Type more to narrow them.'),
      );
    placeItems(results, [...next.values(), ...hints]);
  }

  function search(): void {
    clearTimeout(timer);
    const query = field.value.trim();
    const mine = ++sequence;
    results.hidden = query === '';
    onActive(query !== '');
    if (!query) {
      rows = new Map();
      results.replaceChildren();
      return;
    }
    if (rows.size === 0) placeItems(results, [hintItem('Searching…')]);
    timer = setTimeout(() => {
      api.call('projectFiles.search', { projectId, query }).then(
        ({ files, truncated }) => {
          if (mine === sequence) draw(query, files, truncated);
        },
        (error: unknown) => {
          if (mine === sequence)
            placeItems(results, [hintItem(errorText(error))]);
        },
      );
    }, SEARCH_PAUSE_MS);
  }

  field.addEventListener('input', search);
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || field.value === '') return;
    // Escape empties the field first; the next one is the view's.
    event.preventDefault();
    event.stopPropagation();
    field.value = '';
    search();
  });

  return {
    field,
    results,
    setProject(id) {
      if (id === projectId) return;
      projectId = id;
      field.value = '';
      search();
    },
    refresh: search,
    hide() {
      clearTimeout(timer);
      sequence++;
    },
  };
}
