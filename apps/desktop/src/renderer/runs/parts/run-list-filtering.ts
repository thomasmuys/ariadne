import {
  MAX_RUN_SEARCH_HITS,
  runPasses,
  type AgentRun,
} from '@ariadne/contracts';
import { outsideArchived } from '../../archived-projects.ts';
import { el } from '../../dom.ts';
import { createEmptyState } from '../../empty-state.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { inUse, isFiltered, toRunFilter } from '../state/run-filters.ts';
import type { RunsContext } from './context.ts';
import { createRunFilterBar } from './run-filter-bar.ts';

/** How long typing rests before the words are searched. */
const SEARCH_DELAY_MS = 150;

/** The runs a list shows under its filters and words. */
export interface FilteredRuns {
  shown: AgentRun[];
  /** How many runs there are before the filters and words. */
  total: number;
  /** Whether a filter or words narrow the list. */
  narrowed: boolean;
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
  const summary = el('p', { className: 'filter-summary runs-filter-summary' });
  summary.setAttribute('aria-live', 'polite');
  const element = el(
    'div',
    { className: 'runs-side-head' },
    bar.element,
    summary,
  );
  /** Every search of the typed words asks anew; leaving drops it. */
  const searches = latestAnswer(() => context.visible);
  /** The runs that hold the typed words, as the last search found them. */
  let matches: Set<string> | undefined;
  /** The last search failed: the list can't say which runs match. */
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const states = emptyStates({
    clear: () => {
      bar.clear();
      bar.focus();
    },
    retry: () => void searchNow(),
  });

  const filterNow = () =>
    toRunFilter(bar.query.filters, {
      now: new Date(),
      selectedProject: context.selectedProject(),
    });

  function searchSoon(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void searchNow(), SEARCH_DELAY_MS);
  }

  /** Asks the host which runs hold the typed words, then draws. */
  async function searchNow(): Promise<void> {
    clearTimeout(timer);
    const words = bar.query.words.trim();
    if (!words) {
      searches.drop();
      matches = undefined;
      failed = false;
      render();
      return;
    }
    const mine = searches.ask();
    const { projectId } = filterNow();
    try {
      const hits = await context.api.call('runs.search', {
        query: words,
        limit: MAX_RUN_SEARCH_HITS,
        ...(projectId === undefined ? {} : { projectId }),
      });
      if (mine.stale()) return;
      matches = new Set(hits.map((hit) => hit.id));
      failed = false;
    } catch (error) {
      if (mine.stale()) return;
      failed = true;
      context.onError(error);
    }
    render();
  }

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
      const words = bar.query.words.trim() !== '';
      const narrowed = words || isFiltered(inUse(bar.query.filters, selected));
      const shown = pool.filter(
        (run) =>
          runPasses(run, filter) && (!words || !matches || matches.has(run.id)),
      );
      summary.textContent = narrowed
        ? `Showing ${shown.length} of ${known.length} runs`
        : '';
      return { shown, total: known.length, narrowed };
    },
    emptyState({ shown, total, narrowed }) {
      if (!narrowed) return undefined;
      if (failed) return states.failed;
      return shown.length === 0 && total > 0 ? states.noMatch : undefined;
    },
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
    cancel() {
      searches.drop();
      clearTimeout(timer);
    },
  };
}

/** What stands in for runs the filters left out, or a failed search. */
function emptyStates({ clear, retry }: { clear(): void; retry(): void }) {
  const noMatch = createEmptyState({
    text: 'No runs match these filters.',
    action: { label: 'Clear filters', run: clear },
    compact: true,
  });
  const failed = createEmptyState({
    text: 'Runs could not be searched.',
    action: { label: 'Try again', run: retry },
    compact: true,
  });
  return { noMatch: noMatch.element, failed: failed.element };
}
