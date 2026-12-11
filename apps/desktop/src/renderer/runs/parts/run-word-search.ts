import { MAX_RUN_SEARCH_HITS, type RunFilter } from '@ariadne/contracts';
import { latestAnswer } from '../../latest-answer.ts';
import type { RunsContext } from './context.ts';

/** How long typing rests before the words are searched. */
const SEARCH_DELAY_MS = 150;

export interface RunWordSearch {
  /** Searches the words a moment after the typing rests. */
  searchSoon(): void;
  /** Asks the host at once which runs hold the words, then draws. */
  searchNow(): Promise<void>;
  /**
   * The runs to show for `words`: the last answer for them, or for fewer
   * letters of them (a wider set the host narrows soon), with the same
   * filters; undefined until such an answer is in.
   */
  matchesFor(words: string): ReadonlySet<string> | undefined;
  /** The last search failed: the list can't say which runs match. */
  failed(): boolean;
  /** Drops an answer on its way and a search waiting to go. */
  cancel(): void;
}

/** The host's answers to the runs list's words, newest first to win. */
export function createRunWordSearch({
  context,
  words,
  filter,
  scope,
  found,
}: {
  context: RunsContext;
  /** The words typed, trimmed. */
  words(): string;
  filter(): RunFilter;
  /** What an answer depends on besides the words, as one string. */
  scope(): string;
  /** An answer came in: the list draws. */
  found(): void;
}): RunWordSearch {
  /** Every search of the typed words asks anew; leaving drops it. */
  const searches = latestAnswer(() => context.visible);
  let matches: { ids: Set<string>; words: string; scope: string } | undefined;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function searchNow(): Promise<void> {
    clearTimeout(timer);
    const typed = words();
    if (!typed) {
      searches.drop();
      matches = undefined;
      failed = false;
      found();
      return;
    }
    const mine = searches.ask();
    const asked = scope();
    try {
      // The whole filter, so a cap on the answer counts only runs that pass.
      const hits = await context.api.call('runs.search', {
        ...filter(),
        query: typed,
        limit: MAX_RUN_SEARCH_HITS,
      });
      if (mine.stale()) return;
      matches = {
        ids: new Set(hits.map((hit) => hit.id)),
        words: typed,
        scope: asked,
      };
      failed = false;
    } catch {
      // Said in the list itself, with Try again.
      if (mine.stale()) return;
      failed = true;
    }
    found();
  }

  return {
    searchSoon() {
      clearTimeout(timer);
      timer = setTimeout(() => void searchNow(), SEARCH_DELAY_MS);
    },
    searchNow,
    matchesFor(typed) {
      if (matches?.scope !== scope()) return undefined;
      return typed.startsWith(matches.words) ? matches.ids : undefined;
    },
    failed: () => failed,
    cancel() {
      searches.drop();
      clearTimeout(timer);
    },
  };
}
