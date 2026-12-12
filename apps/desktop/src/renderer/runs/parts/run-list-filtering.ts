import { runPasses, type AgentRun } from '@ariadne/contracts';
import { outsideArchived } from '../../archived-projects.ts';
import { el } from '../../dom.ts';
import { createEmptyState } from '../../empty-state.ts';
import { inUse, isFiltered, toRunFilter } from '../state/run-filters.ts';
import type { RunsContext } from './context.ts';
import { createRunFilterBar, type RunFilterBar } from './run-filter-bar.ts';
import { createRunWordSearch } from './run-word-search.ts';

/** The runs a list shows under its filters and words. */
interface FilteredRuns {
  shown: AgentRun[];
  /** How many runs there are before the filters and words. */
  total: number;
  /** Whether a filter or words narrow the list. */
  narrowed: boolean;
  /** Clearing filters would bring back the open run. */
  hiddenSelection: boolean;
  /** The words typed have no answer yet: nothing is shown meanwhile. */
  searching: boolean;
}

export interface RunListFiltering {
  /** The search box, the filters and how many runs they let through. */
  readonly element: HTMLElement;
  /** The runs to show, from those the view knows. */
  filtered(): FilteredRuns;
  /**
   * What stands in for a list the filters or words left empty, or a
   * search that failed; undefined when the list shows runs, or has none.
   */
  emptyState(runs: FilteredRuns): HTMLElement | undefined;
  /** Says how many runs the filters and words let through. */
  describe(runs: FilteredRuns): void;
  focus(): void;
  /** A run changed: while words are typed, they are searched again. */
  runChanged(): void;
  /** A list arrived: the choices follow, and the words are searched again. */
  loaded(): Promise<void>;
  /** Projects or agents changed: the choices follow, and the list. */
  choicesChanged(): void;
  cancel(): void;
}

/**
 * The runs list's filters and its Find runs box. The filters are checked
 * here, on the runs the view holds, so a run that changes moves in or out
 * at once; the words are matched by the host, which knows every message.
 */
export function createRunListFiltering(
  context: RunsContext,
  render: () => void,
  focusSelected: () => void,
): RunListFiltering {
  const bar = createRunFilterBar({
    projects: context.projects,
    archivedProjects: context.archivedProjects,
    selectedProject: context.selectedProject,
    changed: () => {
      render();
      searchSoon();
    },
  });
  const { element, describe } = createListHeader(bar, focusSelected);
  const filterNow = () =>
    toRunFilter(bar.query.filters, {
      now: new Date(),
      selectedProject: context.selectedProject(),
    });
  const search = createRunWordSearch({
    context,
    words: () => bar.query.words.trim(),
    filter: filterNow,
    // What an answer depends on besides the words.
    scope: () =>
      JSON.stringify([bar.query.filters, context.selectedProject() ?? null]),
    found: render,
  });
  const { searchNow, searchSoon } = search;
  const states = emptyStates({
    clear: () => {
      bar.clear();
      bar.focus();
    },
    retry: () => {
      // The button goes once the list draws: the keyboard waits in the box.
      bar.focus();
      void searchNow();
    },
  });

  return {
    element,
    filtered() {
      const selected = context.selectedProject();
      const all = context.list.shown(selected);
      const filter = filterNow();
      // All projects leaves archived ones out, as pages and tasks do,
      // unless the project filter picked one of them.
      const known =
        selected === undefined
          ? outsideArchived(all, context.archivedProjects())
          : all;
      const pool = filter.projectId === undefined ? known : all;
      const words = bar.query.words.trim();
      const found = words ? search.matchesFor(words) : undefined;
      const searching = words !== '' && !found && !search.failed();
      const narrowed =
        words !== '' || isFiltered(inUse(bar.query.filters, selected));
      const shown = searching
        ? []
        : pool.filter(
            (run) => runPasses(run, filter) && (!found || found.has(run.id)),
          );
      const open = context.selected && context.list.get(context.selected);
      const hiddenSelection =
        narrowed &&
        !searching &&
        !search.failed() &&
        !!open &&
        known.includes(open) &&
        !shown.includes(open);
      return {
        shown,
        total: known.length,
        narrowed,
        searching,
        hiddenSelection,
      };
    },
    emptyState({ shown, total, narrowed, searching, hiddenSelection }) {
      if (!narrowed) return undefined;
      if (search.failed()) return states.failed;
      if (searching) return states.searching;
      if (shown.length || !total) return undefined;
      return hiddenSelection ? states.noMatchText : states.noMatch;
    },
    describe,
    focus: () => bar.focus(),
    runChanged() {
      if (bar.query.words.trim()) searchSoon();
    },
    async loaded() {
      bar.render();
      // The words may find other runs in another project.
      if (bar.query.words.trim()) await searchNow();
    },
    choicesChanged() {
      bar.render();
      render();
    },
    cancel: () => search.cancel(),
  };
}

function createListHeader(bar: RunFilterBar, focusSelected: () => void) {
  const summary = el('p', { className: 'filter-summary runs-filter-summary' });
  summary.setAttribute('aria-live', 'polite');
  const element = el(
    'div',
    { className: 'runs-side-head' },
    bar.element,
    summary,
  );
  const clear = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Clear filters',
  });
  clear.addEventListener('click', () => {
    bar.clear();
    focusSelected();
  });
  return {
    element,
    describe({
      shown,
      total,
      narrowed,
      searching,
      hiddenSelection,
    }: FilteredRuns) {
      const count = !narrowed
        ? ''
        : searching
          ? 'Searching…'
          : `Showing ${shown.length} of ${total} ${total === 1 ? 'run' : 'runs'}`;
      if (hiddenSelection) {
        summary.textContent = count + '. This run is hidden by your filters.';
        if (!clear.parentElement) element.append(clear);
      } else {
        summary.textContent = count;
        if (document.activeElement === clear) bar.focus();
        clear.remove();
      }
    },
  };
}

/** What stands in for runs the filters left out, or a failed search. */
function emptyStates({ clear, retry }: { clear(): void; retry(): void }) {
  const text = 'No runs match these filters.';
  const noMatchText = el('p', {
    className: 'hint runs-empty',
    textContent: text,
  });
  const noMatch = createEmptyState({
    text,
    action: { label: 'Clear filters', run: clear },
    compact: true,
  });
  const failed = createEmptyState({
    text: 'Runs could not be searched.',
    action: { label: 'Try again', run: retry },
    compact: true,
  });
  const searching = el('p', {
    className: 'hint runs-empty',
    textContent: 'Searching…',
  });
  return {
    noMatchText,
    noMatch: noMatch.element,
    failed: failed.element,
    searching,
  };
}
