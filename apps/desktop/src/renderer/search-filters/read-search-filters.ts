import { localDay, type SearchKind } from '@ariadne/contracts';
import { projectAt, projectWords } from '../task-words/read-task-words.ts';
import { readSearchDay } from './search-dates.ts';

/** A project a search can keep to with `#Name`. */
export interface FilterProject {
  id: string;
  name: string;
}

/** A day a search starts or ends at, and the words that named it. */
interface FilterDay {
  /** The local day, `YYYY-MM-DD`. */
  day: string;
  /** As typed after `after:` or `before:`, such as `last week`. */
  words: string;
}

/** What a search is narrowed to. Each can be left out. */
export interface SearchFilters {
  kind?: SearchKind;
  project?: FilterProject;
  after?: FilterDay;
  before?: FilterDay;
}

export type FilterName = keyof SearchFilters;

/** Each filter's name, in the order chips show them. */
export const FILTER_NAMES: readonly FilterName[] = [
  'kind',
  'project',
  'after',
  'before',
];

/** The words that narrow to each kind, as typed before `:`. */
const KIND_WORDS: Record<string, SearchKind> = {
  page: 'page',
  pages: 'page',
  task: 'task',
  tasks: 'task',
  mail: 'mail',
  event: 'event',
  events: 'event',
  chat: 'chat',
  chats: 'chat',
  run: 'run',
  runs: 'run',
  file: 'file',
  files: 'file',
  tab: 'tab',
  tabs: 'tab',
  web: 'web',
  site: 'web',
  sites: 'web',
};

/** A filter read from the text, and where its words are. */
export interface FoundFilter {
  filters: SearchFilters;
  /** Where its words start and end in the text. */
  start: number;
  end: number;
  /**
   * Typing can no longer change it: a space follows, and either no word to
   * come could make it longer (`#Cave` while a project `Cave Game` exists)
   * or the next word is typed in full and didn't.
   */
  settled: boolean;
}

export interface ReadFilters {
  /** In the order they come in the text; a later one of a name wins. */
  found: FoundFilter[];
  /** What to search for: the text without the filters' words. */
  words: string;
}

export interface ReadFiltersOptions {
  projects: readonly FilterProject[];
  now: Date;
}

/**
 * Longest text read for filters; longer text is searched as typed. The
 * search box takes 500 characters.
 */
const MAX_FILTER_TEXT = 1_000;

/** A word of the text, where it is, and its lower-case form. */
interface Word {
  key: string;
  start: number;
  end: number;
}

/** Splits on runs of whitespace in one pass; never a regex over the text. */
function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  let start = -1;
  for (let i = 0; i <= text.length; i += 1) {
    const space = i === text.length || /\s/.test(text.charAt(i));
    if (space && start >= 0) {
      const key = text.slice(start, i).toLowerCase();
      words.push({ key, start, end: i });
      start = -1;
    } else if (!space && start < 0) start = i;
  }
  return words;
}

/** What a reader found at a word: the filter, and the words it took. */
interface Read {
  filters: SearchFilters;
  count: number;
  /** Its last word ends inside the first word it took (`page:plan`). */
  end?: number;
  /** A word still to be typed could change it. */
  open: boolean;
}

/** `page:`, `tasks:`, `web:`, with words straight after (`page:plan`). */
function readKind(word: Word): Read | undefined {
  const colon = word.key.indexOf(':');
  const kind = colon > 0 ? KIND_WORDS[word.key.slice(0, colon)] : undefined;
  if (!kind) return undefined;
  const rest = colon + 1 < word.key.length;
  return {
    filters: { kind },
    count: 1,
    open: false,
    ...(rest ? { end: word.start + colon + 1 } : {}),
  };
}

/** `after:` or `before:` and a day: `after:monday`, `before: 14 dec`. */
function readDay(
  words: readonly Word[],
  i: number,
  text: string,
  now: Date,
): Read | 'started' | undefined {
  const word = words[i]!;
  const edge = /^(after|before):/.exec(word.key)?.[1];
  if (edge !== 'after' && edge !== 'before') return undefined;
  const inWord = word.key.slice(edge.length + 1);
  const keys = [
    ...(inWord ? [inWord] : []),
    ...words.slice(i + 1, i + 4).map((w) => w.key),
  ];
  const found = readSearchDay(keys, now);
  if (!found) return 'started';
  const count = found.count + (inWord ? 0 : 1);
  const last = words[i + count - 1]!;
  const first = inWord ? word.start + edge.length + 1 : words[i + 1]!.start;
  const day: FilterDay = {
    day: localDay(found.day),
    words: text.slice(first, last.end),
  };
  return { filters: { [edge]: day }, count, open: found.open };
}

/**
 * `#` and a project's name; open while a longer name could still come:
 * `#cave g` may yet be `#Cave Game`, `#cave plan` no longer.
 */
function readProject(
  words: readonly Word[],
  i: number,
  projects: readonly FilterProject[],
): Read | undefined {
  const keys = words.map((w) => w.key.replace(/[,.]$/, ''));
  const found = projectAt(keys, i, projects);
  if (!found) return undefined;
  const typed = keys
    .slice(i, i + found.count)
    .join(' ')
    .slice(1);
  // A longer name could still come, with the next word as far as typed.
  const next = keys[i + found.count] ?? '';
  const open = projects.some((p) =>
    projectWords(p.name).join(' ').startsWith(`${typed} ${next}`),
  );
  return {
    filters: { project: { id: found.project.id, name: found.project.name } },
    count: found.count,
    open,
  };
}

/**
 * Reads the filters in what was typed in the search box: `page:` and the
 * other kinds, `#Project`, `after:` and `before:` with a day as task
 * words take it. The rest is what to search for. A filter's words are
 * read only once complete (`after:` alone is left out of the search but
 * narrows nothing). The text is untrusted: it is read only up to
 * `MAX_FILTER_TEXT` characters, one word at a time, and every step moves
 * on by at least one word.
 */
export function readSearchFilters(
  text: string,
  { projects, now }: ReadFiltersOptions,
): ReadFilters {
  if (text.length > MAX_FILTER_TEXT) return { found: [], words: text.trim() };
  const words = wordsOf(text);
  const found: FoundFilter[] = [];
  const kept: string[] = [];
  for (let i = 0; i < words.length;) {
    const word = words[i]!;
    const read =
      readKind(word) ??
      readDay(words, i, text, now) ??
      readProject(words, i, projects);
    if (read === undefined) {
      kept.push(text.slice(word.start, word.end));
      i += 1;
      continue;
    }
    if (read === 'started') {
      i += 1;
      continue;
    }
    const last = words[i + read.count - 1]!;
    const end = read.end ?? last.end;
    const next = words[i + read.count];
    // A word typed in full after it, which would have made it longer if it
    // could; one still being typed (`#cave g`) might yet.
    const more = next !== undefined && next.end < text.length;
    // A space after it, and nothing still to come that could change it.
    const spaced = end < text.length && /\s/.test(text.charAt(end));
    found.push({
      filters: read.filters,
      start: word.start,
      end,
      settled:
        read.end !== undefined || read.filters.kind !== undefined
          ? true
          : spaced && (more || !read.open),
    });
    if (read.end !== undefined) kept.push(text.slice(read.end, word.end));
    i += read.count;
  }
  return { found, words: kept.join(' ') };
}

/** `filters` with those `found` laid over them, later ones winning. */
export function withFound(
  filters: SearchFilters,
  found: readonly FoundFilter[],
): SearchFilters {
  return found.reduce<SearchFilters>(
    (all, each) => ({ ...all, ...each.filters }),
    filters,
  );
}

/**
 * The text without the words of the settled filters in `found`, with the
 * place `caret` moves to. Spaces left doubled where words came out are
 * taken in once, so the words around stay apart by one.
 */
export function withoutSettled(
  text: string,
  found: readonly FoundFilter[],
  caret: number,
): { text: string; caret: number } {
  let out = '';
  let at = 0;
  let moved = caret;
  for (const each of found) {
    if (!each.settled) continue;
    let end = each.end;
    while (end < text.length && /\s/.test(text.charAt(end))) end += 1;
    // The last space before the words stays, unless at the start.
    out += text.slice(at, each.start);
    if (caret >= end) moved -= end - each.start;
    else if (caret > each.start) moved -= caret - each.start;
    at = end;
  }
  out += text.slice(at);
  return { text: out, caret: Math.max(0, Math.min(moved, out.length)) };
}
