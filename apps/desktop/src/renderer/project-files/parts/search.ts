import { MIN_TEXT_QUERY, type FoundFile } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { fileRow, hintItem, placeItems, type FileActions } from './rows.ts';
import { createTextHitRows, placeOf } from './text-hits.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** How long typing must pause before the host is asked. */
export const SEARCH_PAUSE_MS = 150;
/** How often a search inside files is asked again while a folder is read. */
export const READING_POLL_MS = 1000;

export interface FileSearchOptions {
  api: Pick<AriadneBridge, 'call'>;
  actions: FileActions;
  /** Called when the field goes from empty to filled, or back. */
  onActive(active: boolean): void;
}

export interface FileSearch {
  readonly field: HTMLInputElement;
  readonly results: HTMLElement;
  /** Searches another project's folders from now on, starting empty. */
  setProject(projectId: string): void;
  /** Searches again for what the field holds, if anything. */
  refresh(): void;
  /** Drops answers still on their way. */
  hide(): void;
}

/** A group of results under a section label: Names or In files. */
function group(label: string, listLabel: string) {
  const heading = el('h3', {
    className: 'file-group-label',
    textContent: label,
  });
  const list = el('ul', { className: 'file-list' });
  list.setAttribute('aria-label', listLabel);
  return { heading, list };
}

/** The Names group's rows, kept for files found again. */
function createNameRows(actions: FileActions) {
  let rows = new Map<string, HTMLLIElement>();
  return {
    draw(list: HTMLElement, query: string, files: FoundFile[], more: boolean) {
      const next = new Map<string, HTMLLIElement>();
      for (const file of files) {
        const row =
          rows.get(file.path) ??
          fileRow({ ...file, detail: placeOf(file.within) }, actions);
        next.set(file.path, row);
      }
      rows = next;
      const hints = [];
      if (files.length === 0)
        hints.push(hintItem(`No file names have “${query}” in them.`));
      else if (more)
        hints.push(
          hintItem('Only the first matches show. Type more to narrow them.'),
        );
      placeItems(list, [...next.values(), ...hints]);
    },
    clear() {
      rows = new Map();
    },
    get size() {
      return rows.size;
    },
  };
}

/**
 * Finds files in a project's linked folders as the user types: by name,
 * and from three letters on also by the words inside them. The two are
 * asked apart, each with its own `latestAnswer`, so a slow search inside
 * files never holds back the names. Only the newest answer of each kind is
 * drawn, and rows for files found again stay.
 */
export function createFileSearch({
  api,
  actions,
  onActive,
}: FileSearchOptions): FileSearch {
  const field = el('input', {
    type: 'search',
    className: 'field file-search',
    placeholder: 'Find a file or words in files',
  });
  field.setAttribute('aria-label', 'Find a file or words in files');
  const names = group('Names', 'Files found by name');
  const inFiles = group('In files', 'Lines found in files');
  inFiles.list.classList.add('file-text-results');
  const results = el(
    'div',
    { className: 'file-results' },
    names.heading,
    names.list,
    inFiles.heading,
    inFiles.list,
  );
  results.hidden = true;
  let projectId = '';
  const nameSearches = latestAnswer();
  const textSearches = latestAnswer();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;
  const nameRows = createNameRows(actions);
  const textRows = createTextHitRows(actions);

  function searchNames(query: string): void {
    const mine = nameSearches.ask();
    api.call('projectFiles.search', { projectId, query }).then(
      ({ files, truncated }) => {
        if (!mine.stale()) nameRows.draw(names.list, query, files, truncated);
      },
      (error: unknown) => {
        if (mine.stale()) return;
        nameRows.clear();
        placeItems(names.list, [hintItem(errorText(error))]);
      },
    );
  }

  function searchText(query: string): void {
    clearTimeout(poll);
    const mine = textSearches.ask();
    api.call('projectFiles.searchText', { projectId, query }).then(
      (answer) => {
        if (mine.stale()) return;
        const reading = textRows.draw(inFiles.list, query, answer);
        // A folder still read the first time has more to give: ask again.
        if (reading)
          poll = setTimeout(() => {
            if (!mine.stale()) searchText(query);
          }, READING_POLL_MS);
      },
      (error: unknown) => {
        if (mine.stale()) return;
        textRows.clear();
        placeItems(inFiles.list, [hintItem(errorText(error))]);
      },
    );
  }

  function search(): void {
    clearTimeout(timer);
    clearTimeout(poll);
    const query = field.value.trim();
    nameSearches.drop();
    textSearches.drop();
    const inside = [...query].length >= MIN_TEXT_QUERY;
    results.hidden = query === '';
    onActive(query !== '');
    // The labels show only when both groups do.
    names.heading.hidden = !inside;
    inFiles.heading.hidden = !inside;
    inFiles.list.hidden = !inside;
    if (!inside) {
      textRows.clear();
      inFiles.list.replaceChildren();
    }
    if (!query) {
      nameRows.clear();
      names.list.replaceChildren();
      return;
    }
    if (nameRows.size === 0) placeItems(names.list, [hintItem('Searching…')]);
    if (inside && textRows.size === 0)
      placeItems(inFiles.list, [hintItem('Searching…')]);
    timer = setTimeout(() => {
      searchNames(query);
      if (inside) searchText(query);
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
      clearTimeout(poll);
      nameSearches.drop();
      textSearches.drop();
    },
  };
}
