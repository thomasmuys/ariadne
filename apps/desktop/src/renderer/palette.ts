import {
  type EventSearchHit,
  type MailSearchHit,
  type MeaningHit,
  type MeaningResult,
  type Page,
  type PageSearchHit,
  type SiteSuggestion,
  TASK_SEARCH_HITS,
  type TaskSearchHit,
} from '@ariadne/contracts';
import { shortUrl } from './browser/site-menu.ts';
import { rankCommands, type CommandMatch } from './commands/rank.ts';
import { keyLabel, type Command } from './commands/registry.ts';
import { latestAnswer, type Asked } from './latest-answer.ts';
import { subjectLine } from './mail/sender.ts';
import { renderResults } from './palette-rows.ts';
import type { FilterBar, FilteredQuery } from './search-filters/filter-bar.ts';
import type { SearchFilters } from './search-filters/read-search-filters.ts';
import { hasFilters } from './search-filters/filter-words.ts';

/**
 * How long a typed key waits before words are searched: long enough to
 * take a few quick keys at once, short of the 100 ms budget (#706).
 */
const WORDS_AFTER_MS = 25;

/** How much longer search by meaning and inside files wait. */
const SLOW_SOURCES_AFTER_MS = 60;

/**
 * One row in the palette: a page, a task with its key, a command, a tab open
 * in the browser, a site from the browser's bookmarks or history, a message
 * in the inbox, a calendar event, a chat conversation, an agent run, or a line inside a file of
 * a project's linked folders.
 */
export interface PaletteHit {
  kind:
    | 'page'
    | 'task'
    | 'command'
    | 'tab'
    | 'site'
    | 'event'
    | 'mail'
    | 'chat'
    | 'run'
    | 'file';
  id: string;
  title: string;
  /** The title with its matched words marked by the host, when any matched. */
  titleMatch?: string;
  /** Matched text with markers from the host, for pages. */
  snippet: string;
  /** The task's key, such as `T-3`. */
  key?: string;
  /** Found by meaning rather than by the words typed. */
  related?: boolean;
  /** A command's key, such as `Ctrl D`. */
  shortcut?: string;
  /** A site's or open tab's address; the profile a site was last visited in. */
  url?: string;
  profile?: string;
  event?: EventSearchHit;
  /** A file's path, for a line found inside it. */
  path?: string;
  /** The message a conversation opens at: the one its words matched in. */
  messageId?: number;
  /**
   * Said after the title: Tab for an open tab, Bookmark or Visited for a site, Mail for a
   * message, Chat for a conversation, Run for an agent run, In files for a
   * line inside a file.
   */
  tag?: string;
  /**
   * The heading it is listed under, before anything is typed: Recent or
   * Suggested. Search results have none.
   */
  section?: string;
}

/** Most bookmarks and visited pages the palette lists for one search. */
export const MAX_SITE_HITS = 5;

/** A bookmark or visited page as a palette row. */
export const siteHit = (site: SiteSuggestion): PaletteHit => ({
  kind: 'site',
  id: site.url,
  title: site.title || shortUrl(site.url),
  snippet: shortUrl(site.url),
  url: site.url,
  tag: site.bookmarked ? 'Bookmark' : 'Visited',
  ...(site.profile ? { profile: site.profile } : {}),
});

/** Said after a message's subject in the palette. */
export const MAIL_TAG = 'Mail';

/** Most messages the palette lists for one search. */
export const MAX_MAIL_HITS = 5;

/** Longest folder name a mail row's tag shows. */
const MAX_TAG_FOLDER = 30;

/**
 * A message as a palette row: its subject, sender and match, tagged with
 * its folder when it is not in the inbox.
 */
export const mailHit = (hit: MailSearchHit): PaletteHit => {
  const place =
    hit.place && hit.place.length > MAX_TAG_FOLDER
      ? `${hit.place.slice(0, MAX_TAG_FOLDER - 1)}…`
      : hit.place;
  return {
    kind: 'mail',
    id: String(hit.id),
    title: subjectLine(hit.subject),
    snippet: hit.snippet,
    tag: place ? `${MAIL_TAG} · ${place}` : MAIL_TAG,
  };
};

export const pageHit = ({ titleMatch, ...hit }: PageSearchHit): PaletteHit => ({
  kind: 'page',
  ...hit,
  ...(titleMatch ? { titleMatch } : {}),
});

const taskHit = (task: TaskSearchHit): PaletteHit => ({
  kind: 'task',
  id: task.id,
  title: task.title,
  ...(task.titleMatch ? { titleMatch: task.titleMatch } : {}),
  snippet: '',
  key: task.key,
});

/** Most tasks the palette lists for one search; the host finds them. */
export const MAX_TASK_HITS = TASK_SEARCH_HITS;

/** Puts the tasks the host found before the pages it found. */
export function withTaskHits(
  tasks: readonly TaskSearchHit[],
  pages: readonly PaletteHit[],
): PaletteHit[] {
  return [...tasks.map(taskHit), ...pages];
}

/** Most rows the palette shows for one search. */
export const MAX_HITS = 20;

/**
 * Adds what the host found by meaning after the word matches, leaving out
 * anything already listed, up to `most` rows.
 */
export function withMeaningHits(
  hits: readonly PaletteHit[],
  meaning: readonly MeaningHit[],
  most = MAX_HITS,
): PaletteHit[] {
  const listed = new Set(hits.map((hit) => `${hit.kind}:${hit.id}`));
  const related: PaletteHit[] = meaning
    .filter((hit) => !listed.has(`${hit.kind}:${hit.id}`))
    .map((hit) => ({
      kind: hit.kind,
      id: hit.id,
      title: hit.title,
      snippet: hit.snippet,
      ...(hit.kind === 'task' ? { key: hit.key } : {}),
      related: true,
    }));
  // Lines inside files don't count, so they never push related rows out.
  const files = hits.filter((hit) => hit.kind === 'file').length;
  return [...hits, ...related].slice(0, Math.max(most + files, hits.length));
}

/**
 * Puts lines found inside files after what search found by words and
 * before anything found by meaning, so the order is the same whichever
 * arrives first. Says where they went.
 */
export function withFileHits(
  hits: readonly PaletteHit[],
  files: readonly PaletteHit[],
): { hits: PaletteHit[]; at: number } {
  const related = hits.findIndex((hit) => hit.related);
  const at = related === -1 ? hits.length : related;
  return { hits: [...hits.slice(0, at), ...files, ...hits.slice(at)], at };
}

/** Whether a query is worth a search by meaning: not a key or a fragment. */
export function wantsMeaning(query: string): boolean {
  const text = query.trim();
  return (
    text.length >= 3 &&
    !/^t-?\d+$/i.test(text) &&
    commandQuery(query) === undefined
  );
}

/** The text after a leading `>`, which asks for commands only. */
export function commandQuery(query: string): string | undefined {
  const text = query.trimStart();
  return text.startsWith('>') ? text.slice(1) : undefined;
}

export const commandHit = (command: Command, mac: boolean): PaletteHit => ({
  kind: 'command',
  id: command.id,
  title: command.title,
  snippet: '',
  ...(command.key
    ? { shortcut: keyLabel(command.key, mac) }
    : command.letter
      ? { shortcut: command.letter.toUpperCase() }
      : {}),
});

/** Every command that matches `text`, for a query after `>`. */
export function commandHits(
  text: string,
  commands: readonly Command[],
  mac: boolean,
): PaletteHit[] {
  return rankCommands(text, commands).map(({ command }) =>
    commandHit(command, mac),
  );
}

/** Most commands listed with the search results, before and after them. */
export const MAX_COMMAND_HITS = 3;

/**
 * Adds commands to what search `found`: those whose title starts with the
 * text before it (typing "new task" then Enter makes a task), those that
 * match by word after it. A single letter lists none.
 */
export function withCommandHits(
  query: string,
  commands: readonly Command[],
  found: readonly PaletteHit[],
  mac: boolean,
): PaletteHit[] {
  if (query.trim().length < 2) return [...found];
  const ranked = rankCommands(query, commands);
  const hits = (match: CommandMatch) =>
    ranked
      .filter((entry) => entry.match === match)
      .slice(0, MAX_COMMAND_HITS)
      .map(({ command }) => commandHit(command, mac));
  return [...hits('title'), ...found, ...hits('words')];
}

/** What the palette says under the results while Related ones may be missing. */
function meaningNote(state: MeaningResult['state']): string {
  switch (state) {
    case 'preparing':
      return 'Related results appear once the search model is ready.';
    case 'indexing':
      return 'Some pages are still being indexed for related results.';
    case 'failed':
      return 'Related results are unavailable right now.';
    default:
      return '';
  }
}

/** What the palette shows before anything is typed: recently edited pages. */
export function recentPages(pages: Page[], count = 8): PaletteHit[] {
  return [...pages]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, count)
    .map((page) => pageHit({ id: page.id, title: page.title, snippet: '' }));
}

/** What the palette says when nothing matches `query`. */
function emptyText({ words, filters }: FilteredQuery): string {
  if (commandQuery(words) !== undefined) return 'No commands match';
  return words.trim() || hasFilters(filters)
    ? 'Nothing found'
    : 'Type to search pages, tasks and more';
}

/** A query of words alone, with no filters. */
const wordsOnly = (words: string): FilteredQuery => ({
  words,
  filters: {},
});

export interface PaletteOptions {
  root: HTMLElement;
  input: HTMLInputElement;
  list: HTMLUListElement;
  search(query: FilteredQuery): Promise<PaletteHit[]>;
  /**
   * Matches by meaning, added below once they arrive; undefined when the
   * filters leave nothing they could find.
   */
  related?(query: FilteredQuery): Promise<MeaningResult> | undefined;
  /**
   * Lines inside files, added after the word matches once they arrive;
   * undefined when there is nowhere to look.
   */
  files?(query: FilteredQuery): Promise<PaletteHit[]> | undefined;
  /** The chips that narrow the search, under the box. */
  filters?: FilterBar;
  /** What to say when nothing matches a narrowed search. */
  emptyText?(query: FilteredQuery): string | undefined;
  /** Most rows a query lists, words and meaning together. */
  most?(query: FilteredQuery): number;
  /** What it lists before anything is typed: recent items and suggestions. */
  start(): PaletteHit[];
  /** A page's icon, shown before its title; empty for none. */
  pageIcon(id: string): string;
  open(hit: PaletteHit): void;
  join?(event: EventSearchHit): void;
  /** Calendar events alone for a query, to refresh just those rows. */
  events?(query: FilteredQuery): Promise<PaletteHit[]>;
  onError(error: unknown): void;
}

/** The Ctrl+K palette: finds pages and tasks, and runs commands. */
export function createPalette(options: PaletteOptions): {
  /** Opens empty, or narrowed by `filters` (`mail:` for `/` in Mail). */
  show(filters?: SearchFilters): void;
  hide(): void;
  refreshEvents(): void;
} {
  const { root, input } = options;
  let hits: PaletteHit[] = [];
  let active = 0;
  /** Each keystroke asks anew; closing drops every search on its way. */
  const searches = latestAnswer();
  /** Refreshing only the event rows asks apart from the main search. */
  const eventAnswers = latestAnswer();
  /** The query the rows on screen answer, once its search has arrived. */
  let displayed: FilteredQuery | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returnFocus: HTMLElement | null = null;
  /** Said under the results, such as that Related ones are still coming. */
  let note = '';
  /** Said about the last key (no call to join); lasts until the next change. */
  let notice = '';
  /** What the box asks for now, read when it changes. */
  let asked: FilteredQuery = wordsOnly('');
  /** Reads the box, moving filters typed in full into chips. */
  const read = () => options.filters?.read() ?? wordsOnly(input.value);

  const render = () =>
    renderResults(
      options,
      { hits, active, note: notice || note },
      () => options.emptyText?.(asked) ?? emptyText(asked),
      choose,
    );

  /** The search for the current text, once it has been started. */
  let running: Promise<boolean> | undefined;

  /** Runs the search for the current text. Resolves false if it was superseded. */
  const runSearch = (query: FilteredQuery, mine: Asked): Promise<boolean> =>
    options.search(query).then(
      (found) => {
        // A newer query was typed, or the palette closed, while this one ran.
        if (mine.stale()) return false;
        hits = found;
        active = 0;
        note = '';
        displayed = query;
        render();
        // The slower sources wait for a pause in typing, not every key.
        setTimeout(() => {
          if (mine.stale()) return;
          addFiles(query, mine);
          addRelated(query, mine);
        }, SLOW_SOURCES_AFTER_MS);
        return true;
      },
      (error: unknown) => {
        if (!mine.stale()) options.onError(error);
        return false;
      },
    );

  /**
   * Adds matches by meaning below the word matches once they arrive. Word
   * matches never wait for them, and Enter does not either.
   */
  const addRelated = (query: FilteredQuery, mine: Asked) => {
    if (!wantsMeaning(query.words)) return;
    options.related?.(query)?.then(
      (result) => {
        if (mine.stale() || root.hidden) return;
        hits = withMeaningHits(hits, result.hits, options.most?.(query));
        note = meaningNote(result.state);
        // Rows are only added after the others, so the active one stays.
        render();
      },
      // Word matches are already shown; related ones are a bonus.
      () => {},
    );
  };

  /**
   * Adds lines found inside files once they arrive, after the word
   * matches. Like related matches, nothing waits for them.
   */
  const addFiles = (query: FilteredQuery, mine: Asked) => {
    options.files?.(query)?.then(
      (files) => {
        if (mine.stale() || root.hidden || files.length === 0) return;
        const shown = hits.length;
        const placed = withFileHits(hits, files);
        hits = placed.hits;
        // Keep the same row active when it moved down.
        if (active < shown && active >= placed.at) active += files.length;
        render();
      },
      // The other results are already shown; file lines are a bonus.
      () => {},
    );
  };

  const update = () => {
    clearTimeout(timer);
    running = undefined;
    displayed = undefined;
    notice = '';
    eventAnswers.drop();
    const query = read();
    asked = query;
    const mine = searches.ask();
    if (!query.words.trim() && !hasFilters(query.filters)) {
      note = '';
      hits = options.start();
      active = 0;
      render();
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      running = runSearch(query, mine);
    }, WORDS_AFTER_MS);
  };

  /** Opens the active hit, waiting for results of what was just typed. */
  const chooseActive = (join: boolean) => {
    const mine = searches.last();
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      running = runSearch(asked, mine);
    }
    if (!running) {
      choose(active, join);
      return;
    }
    void running.then((fresh) => {
      if (fresh && !mine.stale() && !root.hidden) choose(active, join);
    });
  };

  const choose = (index: number, join = false) => {
    const hit = hits[index];
    if (!hit) return;
    if (join) {
      if (!hit.event?.callUrl) {
        // Nothing to join: say so and keep the results.
        notice = 'This event has no call link.';
        render();
        return;
      }
      hide();
      options.join?.(hit.event);
      return;
    }
    // A command that opens nothing (a theme) leaves focus where it was.
    hide(hit.kind === 'command');
    options.open(hit);
  };

  function show(filters?: SearchFilters): void {
    if (!root.hidden) {
      input.select();
      return;
    }
    returnFocus = document.activeElement as HTMLElement | null;
    root.hidden = false;
    input.value = '';
    options.filters?.reset(filters);
    update();
    input.focus();
  }

  function hide(restoreFocus = true): void {
    if (root.hidden) return;
    clearTimeout(timer);
    timer = undefined;
    running = undefined;
    notice = '';
    searches.drop();
    eventAnswers.drop();
    // It fades out (styles/motion.css): its field must not keep the keys.
    if (root.contains(document.activeElement)) input.blur();
    root.hidden = true;
    if (restoreFocus) returnFocus?.focus();
    returnFocus = null;
  }

  input.addEventListener('input', update);
  input.addEventListener('keydown', (event) => {
    if (options.filters?.key(event)) {
      event.preventDefault();
      update();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + hits.length) % hits.length;
      notice = '';
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      chooseActive(event.altKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    }
  });
  // Clicking outside the panel closes it.
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) hide();
  });
  input.addEventListener('blur', () => {
    setTimeout(() => {
      if (!root.contains(document.activeElement)) hide(false);
    });
  });

  /**
   * Re-asks only for calendar events (a calendar was added, synced or
   * removed). The other rows, the active one and the typing stay as they
   * are; a first search still on its way is simply asked again.
   */
  function refreshEvents(): void {
    const { kind, project } = asked.filters;
    if (
      root.hidden ||
      !options.events ||
      project ||
      (kind && kind !== 'event') ||
      commandQuery(asked.words) !== undefined
    )
      return;
    if (displayed !== asked) {
      if (running) running = runSearch(asked, searches.ask());
      return;
    }
    const query = asked;
    const mine = eventAnswers.ask();
    options.events(query).then(
      (events) => {
        if (mine.stale() || root.hidden || displayed !== query) return;
        const keep = hits[active];
        const rest = hits.filter((hit) => hit.kind !== 'event');
        const first = hits.findIndex((hit) => hit.kind === 'event');
        const at =
          first >= 0
            ? first
            : rest.findIndex(
                (hit) =>
                  hit.kind === 'site' || hit.kind === 'file' || hit.related,
              );
        rest.splice(at < 0 ? rest.length : at, 0, ...events);
        hits = rest;
        active = Math.max(
          0,
          hits.findIndex(
            (hit) => hit.kind === keep?.kind && hit.id === keep.id,
          ),
        );
        render();
      },
      // The rows on screen are still right enough; say nothing.
      () => {},
    );
  }

  return { show, hide, refreshEvents };
}
