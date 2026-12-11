import {
  MAX_NARROWED_HITS,
  type ConversationSearchHit,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** How long typing rests before the words are searched. */
const SEARCH_DELAY_MS = 150;

/** What the list shows for the words typed. */
export type SearchState =
  /** Nothing typed: the whole list. */
  | { kind: 'off' }
  /** Typed, with no answer for these words yet. */
  | { kind: 'searching'; words: string }
  | { kind: 'found'; words: string; hits: readonly ConversationSearchHit[] }
  | { kind: 'failed'; words: string };

export interface ListSearch {
  /** Searches `words` a moment after the typing rests; none ends the search. */
  type(words: string): void;
  /** Asks the host at once, and answers with the hits for the words typed. */
  searchNow(): Promise<readonly ConversationSearchHit[]>;
  readonly state: SearchState;
  /** Searches the same words again a moment from now: conversations changed. */
  refresh(): void;
  /** Drops an answer on its way and a search waiting to go. */
  cancel(): void;
}

/**
 * The words typed above the conversations list and the host's answer for
 * them: conversations whose titles or messages hold them, each with the
 * message that matched. Only the newest answer counts.
 */
export function createListSearch({
  api,
  open,
  found,
}: {
  api: Pick<AriadneBridge, 'call'>;
  /** Whether the list is on screen: answers for a hidden one are dropped. */
  open(): boolean;
  /** The state changed: the list draws. */
  found(): void;
}): ListSearch {
  const searches = latestAnswer(open);
  let words = '';
  let state: SearchState = { kind: 'off' };
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function searchNow(): Promise<readonly ConversationSearchHit[]> {
    clearTimeout(timer);
    const typed = words;
    if (!typed) return [];
    const mine = searches.ask();
    try {
      const hits = await api.call('conversations.search', {
        query: typed,
        limit: MAX_NARROWED_HITS,
      });
      if (mine.stale()) return hits;
      state = { kind: 'found', words: typed, hits };
      found();
      return hits;
    } catch (error) {
      // Said in the list itself, with Try again.
      if (!mine.stale()) {
        state = { kind: 'failed', words: typed };
        found();
      }
      throw error;
    }
  }

  const soon = () => {
    clearTimeout(timer);
    // A failure shows in the list, with Try again.
    timer = setTimeout(() => void searchNow().catch(() => {}), SEARCH_DELAY_MS);
  };

  return {
    type(next) {
      const typed = next.trim().replace(/\s+/g, ' ');
      if (typed === words) return;
      words = typed;
      if (!typed) {
        searches.drop();
        clearTimeout(timer);
        state = { kind: 'off' };
      } else if (state.kind === 'off') state = { kind: 'searching', words };
      found();
      if (typed) soon();
    },
    searchNow,
    get state() {
      return state;
    },
    refresh() {
      if (words) soon();
    },
    cancel() {
      searches.drop();
      clearTimeout(timer);
    },
  };
}
