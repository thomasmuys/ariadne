import {
  MATCH_END,
  MATCH_START,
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
import { prependIcon } from './page-icons/icon-label.ts';
import { latestAnswer, type Asked } from './latest-answer.ts';

/**
 * How long a typed key waits before words are searched: long enough to
 * take a few quick keys at once, short of the 100 ms budget (#706).
 */
const WORDS_AFTER_MS = 25;

/** How much longer search by meaning and inside files wait. */
const SLOW_SOURCES_AFTER_MS = 60;

/**
 * One row in the palette: a page, a task with its key, a command, a site
 * from the browser's bookmarks or history, a message in the inbox, or a
 * line inside a file of the chosen project's linked folders.
 */
export interface PaletteHit {
  kind: 'page' | 'task' | 'command' | 'site' | 'mail' | 'file';
  id: string;
  title: string;
  /** Matched text with markers from the host, for pages. */
  snippet: string;
  /** The task's key, such as `T-3`. */
  key?: string;
  /** Found by meaning rather than by the words typed. */
  related?: boolean;
  /** A command's key, such as `Ctrl D`. */
  shortcut?: string;
  /** A site's address, and the profile it was last visited in. */
  url?: string;
  profile?: string;
  /** A file's path, for a line found inside it. */
  path?: string;
  /**
   * Said after the title: Bookmark or Visited for a site, Mail for a
   * message, In files for a line inside a file.
   */
  tag?: string;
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

/** Most messages the palette lists for one search. */
export const MAX_MAIL_HITS = 5;

/** A message in the inbox as a palette row: its subject, sender and match. */
export const mailHit = (hit: MailSearchHit): PaletteHit => ({
  kind: 'mail',
  id: String(hit.id),
  title: hit.subject || '(no subject)',
  snippet: hit.snippet,
  tag: 'Mail',
});

export const pageHit = (hit: PageSearchHit): PaletteHit => ({
  kind: 'page',
  ...hit,
});

const taskHit = (task: TaskSearchHit): PaletteHit => ({
  kind: 'task',
  id: task.id,
  title: task.title,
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
 * anything already listed, up to `MAX_HITS` rows.
 */
export function withMeaningHits(
  hits: readonly PaletteHit[],
  meaning: readonly MeaningHit[],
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
  return [...hits, ...related].slice(
    0,
    Math.max(MAX_HITS + files, hits.length),
  );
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

const commandHit = (command: Command, mac: boolean): PaletteHit => ({
  kind: 'command',
  id: command.id,
  title: command.title,
  snippet: '',
  ...(command.key ? { shortcut: keyLabel(command.key, mac) } : {}),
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
export function meaningNote(state: MeaningResult['state']): string {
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

/** A piece of a search snippet, marked when it is a matched word. */
export interface SnippetPart {
  text: string;
  match: boolean;
}

/** Splits a host snippet into plain and matched parts, for safe rendering. */
export function snippetParts(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let match = false;
  let text = '';
  const push = () => {
    if (text) parts.push({ text, match });
    text = '';
  };
  for (const char of snippet) {
    if (char === MATCH_START) {
      push();
      match = true;
    } else if (char === MATCH_END) {
      push();
      match = false;
    } else {
      text += char;
    }
  }
  push();
  return parts;
}

/** What the palette shows before anything is typed: recently edited pages. */
export function recentPages(pages: Page[], count = 8): PaletteHit[] {
  return [...pages]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, count)
    .map((page) => pageHit({ id: page.id, title: page.title, snippet: '' }));
}

/** What the palette says when nothing matches `query`. */
function emptyText(query: string): string {
  if (commandQuery(query) !== undefined) return 'No commands match';
  return query.trim() ? 'Nothing found' : 'No pages yet';
}

/** One result row, the `index`th; pressing it chooses that hit. */
function hitItem(
  hit: PaletteHit,
  { index, active }: { index: number; active: boolean },
  pageIcon: (id: string) => string,
  choose: (index: number) => void,
): HTMLLIElement {
  const item = document.createElement('li');
  item.id = `palette-hit-${index}`;
  item.setAttribute('role', 'option');
  item.setAttribute('aria-selected', String(active));
  item.dataset.kind = hit.kind;
  if (hit.related) item.dataset.related = 'true';
  // Read out too: a command and a page can have the same words.
  if (hit.kind === 'command') item.setAttribute('aria-description', 'Command');
  if (hit.tag) item.setAttribute('aria-description', hit.tag);
  if (hit.key) {
    const key = document.createElement('span');
    key.className = 'hit-key';
    key.textContent = hit.key;
    item.append(key);
  }
  const title = document.createElement('span');
  title.className = 'hit-title';
  title.textContent = hit.title || 'Untitled';
  if (hit.kind === 'page') prependIcon(title, pageIcon(hit.id));
  item.append(title);
  if (hit.shortcut) {
    const shortcut = document.createElement('kbd');
    shortcut.className = 'hit-shortcut';
    shortcut.textContent = hit.shortcut;
    item.append(shortcut);
  }
  if (hit.tag) {
    const tag = document.createElement('span');
    tag.className = 'hit-related';
    tag.textContent = hit.tag;
    tag.setAttribute('aria-hidden', 'true');
    item.append(tag);
  }
  if (hit.related) {
    // Found by meaning: the typed words may not appear. Read out too.
    const tag = document.createElement('span');
    tag.className = 'hit-related';
    tag.textContent = 'Related';
    item.append(tag);
  }
  if (hit.snippet) {
    const snippet = document.createElement('span');
    snippet.className = 'hit-snippet';
    for (const part of snippetParts(hit.snippet)) {
      if (part.match) {
        const mark = document.createElement('mark');
        mark.textContent = part.text;
        snippet.append(mark);
      } else {
        snippet.append(part.text);
      }
    }
    item.append(snippet);
  }
  // mousedown, so the input keeps focus until the page opens.
  item.addEventListener('mousedown', (event) => {
    event.preventDefault();
    choose(index);
  });
  return item;
}

export interface PaletteOptions {
  root: HTMLElement;
  input: HTMLInputElement;
  list: HTMLUListElement;
  search(query: string): Promise<PaletteHit[]>;
  /** Matches by meaning, added below once they arrive. */
  related?(query: string): Promise<MeaningResult>;
  /**
   * Lines inside files, added after the word matches once they arrive;
   * undefined when there is nowhere to look.
   */
  files?(query: string): Promise<PaletteHit[]> | undefined;
  recent(): PaletteHit[];
  /** A page's icon, shown before its title; empty for none. */
  pageIcon(id: string): string;
  open(hit: PaletteHit): void;
  onError(error: unknown): void;
}

/** The Ctrl+K palette: finds pages and tasks, and runs commands. */
export function createPalette(options: PaletteOptions): {
  show(): void;
  hide(): void;
} {
  const { root, input, list } = options;
  let hits: PaletteHit[] = [];
  let active = 0;
  /** Each keystroke asks anew; closing drops every search on its way. */
  const searches = latestAnswer();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returnFocus: HTMLElement | null = null;
  /** Said under the results, such as that Related ones are still coming. */
  let note = '';

  const render = () => {
    list.replaceChildren(
      ...hits.map((hit, index) =>
        hitItem(
          hit,
          { index, active: index === active },
          options.pageIcon,
          choose,
        ),
      ),
    );
    const empty = document.createElement('li');
    empty.className = 'palette-empty';
    empty.setAttribute('role', 'presentation');
    if (hits.length === 0) {
      empty.textContent = emptyText(input.value);
      list.append(empty);
    }
    if (note) {
      const item = document.createElement('li');
      item.className = 'palette-note';
      item.setAttribute('role', 'presentation');
      item.textContent = note;
      list.append(item);
    }
    input.setAttribute('aria-expanded', String(hits.length > 0));
    if (hits.length > 0) {
      input.setAttribute('aria-activedescendant', `palette-hit-${active}`);
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  /** The search for the current text, once it has been started. */
  let running: Promise<boolean> | undefined;

  /** Runs the search for the current text. Resolves false if it was superseded. */
  const runSearch = (query: string, mine: Asked): Promise<boolean> =>
    options.search(query).then(
      (found) => {
        // A newer query was typed, or the palette closed, while this one ran.
        if (mine.stale()) return false;
        hits = found;
        active = 0;
        note = '';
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
  const addRelated = (query: string, mine: Asked) => {
    if (!options.related || !wantsMeaning(query)) return;
    options.related(query).then(
      (result) => {
        if (mine.stale() || root.hidden) return;
        hits = withMeaningHits(hits, result.hits);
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
  const addFiles = (query: string, mine: Asked) => {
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
    const query = input.value;
    const mine = searches.ask();
    if (!query.trim()) {
      note = '';
      hits = options.recent();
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
  const chooseActive = () => {
    const mine = searches.last();
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
      running = runSearch(input.value, mine);
    }
    if (!running) {
      choose(active);
      return;
    }
    void running.then((fresh) => {
      if (fresh && !mine.stale() && !root.hidden) choose(active);
    });
  };

  const choose = (index: number) => {
    const hit = hits[index];
    if (!hit) return;
    // A command that opens nothing (a theme) leaves focus where it was.
    hide(hit.kind === 'command');
    options.open(hit);
  };

  function show(): void {
    if (!root.hidden) {
      input.select();
      return;
    }
    returnFocus = document.activeElement as HTMLElement | null;
    root.hidden = false;
    input.value = '';
    update();
    input.focus();
  }

  function hide(restoreFocus = true): void {
    if (root.hidden) return;
    clearTimeout(timer);
    timer = undefined;
    running = undefined;
    searches.drop();
    root.hidden = true;
    if (restoreFocus) returnFocus?.focus();
    returnFocus = null;
  }

  input.addEventListener('input', update);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (hits.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active = (active + step + hits.length) % hits.length;
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      chooseActive();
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

  return { show, hide };
}
