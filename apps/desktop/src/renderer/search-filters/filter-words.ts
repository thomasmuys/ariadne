import {
  localDay,
  MIN_TEXT_QUERY,
  SEARCH_KINDS,
  type SearchKind,
} from '@ariadne/contracts';
import { dueText } from '../task-fields.ts';
import { projectWords } from '../task-words/read-task-words.ts';
import { readSearchDay } from './search-dates.ts';
import type {
  FilterName,
  FilterProject,
  SearchFilters,
} from './read-search-filters.ts';

/** What each kind's chip says. */
export const KIND_LABELS: Record<SearchKind, string> = {
  page: 'Pages',
  task: 'Tasks',
  mail: 'Mail',
  chat: 'Chats',
  run: 'Runs',
  file: 'Files',
  web: 'Web',
};

/** The word that narrows to each kind, as the guide and tips name it. */
export const KIND_PREFIXES: Record<SearchKind, string> = {
  page: 'page:',
  task: 'task:',
  mail: 'mail:',
  chat: 'chat:',
  run: 'run:',
  file: 'file:',
  web: 'web:',
};

/** A day as a chip says it: today, yesterday, 7 Dec, 14 Dec 2025. */
function dayWords(day: string, today: string): string {
  const text = dueText(day, today);
  return /^(Today|Tomorrow|Yesterday)$/.test(text) ? text.toLowerCase() : text;
}

/** What a filter's chip says, such as `Pages` or `From 7 Dec`. */
export function chipLabel(
  name: FilterName,
  filters: SearchFilters,
  now: Date,
): string {
  const today = localDay(now);
  switch (name) {
    case 'kind':
      return filters.kind ? KIND_LABELS[filters.kind] : '';
    case 'project':
      return filters.project ? `#${filters.project.name}` : '';
    case 'after':
      return filters.after ? `From ${dayWords(filters.after.day, today)}` : '';
    case 'before':
      return filters.before
        ? `Before ${dayWords(filters.before.day, today)}`
        : '';
  }
}

/** Whether `filters` narrows anything. */
export const hasFilters = (filters: SearchFilters): boolean =>
  Object.values(filters).some((value) => value !== undefined);

/** A suggestion under the box: picking it sets `filters` in place of `words`. */
export interface FilterSuggestion {
  label: string;
  filters: SearchFilters;
  /** Where the typed words it replaces start in the text; none for a kind. */
  from?: number;
}

/** Days offered after `after:` and `before:`, as typed. */
const DAY_WORDS = [
  'today',
  'yesterday',
  'this week',
  'last week',
  'this month',
  'last month',
];

/** Most projects offered after `#`. */
const MAX_PROJECT_SUGGESTIONS = 5;

/** Most words of a project's name offered as it is typed. */
const MAX_NAME_WORDS = 4;

/**
 * The project name being typed at the end of `text` after a `#` that
 * starts a word, in lower case, and where the `#` is: `#cave g` while
 * `Cave Game` is typed. Undefined when no `#` is that close to the end.
 */
function projectTyped(
  text: string,
): { typed: string; from: number } | undefined {
  const from = text.lastIndexOf('#');
  if (from < 0 || (from > 0 && !/\s/.test(text.charAt(from - 1)))) {
    return undefined;
  }
  const typed = text.slice(from + 1).toLowerCase();
  const words = typed.split(/\s+/);
  // A finished word after it ends the name: `#cave plan ` is a search.
  if (words.length > MAX_NAME_WORDS || /\s$/.test(typed)) return undefined;
  return { typed, from };
}

/** Projects whose name starts as `typed` does, or has a word that does. */
function projectsTyped(
  projects: readonly FilterProject[],
  { typed, from }: { typed: string; from: number },
): FilterSuggestion[] {
  return projects
    .filter((project) => {
      const name = projectWords(project.name);
      return typed.includes(' ')
        ? name.join(' ').startsWith(typed)
        : name.some((each) => each.startsWith(typed));
    })
    .slice(0, MAX_PROJECT_SUGGESTIONS)
    .map((project) => ({
      label: `#${project.name}`,
      filters: { project: { id: project.id, name: project.name } },
      from,
    }));
}

/** The last word of `text`, if it runs to the end, and where it starts. */
function lastWord(text: string): { word: string; from: number } | undefined {
  const from = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\t')) + 1;
  const word = text.slice(from);
  return word ? { word, from } : undefined;
}

/**
 * What to offer under the box while `text` is typed: projects after a
 * `#`, days after `after:` or `before:`, and otherwise the kinds, unless
 * one is chosen. `#` matches the start of any word of a project's name.
 */
export function filterSuggestions(
  text: string,
  {
    projects,
    filters,
    now,
  }: {
    projects: readonly FilterProject[];
    filters: SearchFilters;
    now: Date;
  },
): FilterSuggestion[] {
  const last = lastWord(text);
  const word = last?.word.toLowerCase() ?? '';
  const named = projectTyped(text);
  const offered = named ? projectsTyped(projects, named) : [];
  // `#` alone with no project like it is a word, such as `#tag`.
  if (offered.length > 0 || word.startsWith('#')) return offered;
  const edge = /^(after|before):(.*)$/.exec(word);
  if (last && edge) {
    const name = edge[1] === 'after' ? 'after' : 'before';
    return DAY_WORDS.filter((words) => words.startsWith(edge[2] ?? '')).flatMap(
      (words) => {
        const found = readSearchDay(words.split(' '), now);
        if (!found) return [];
        const filters = { [name]: { day: localDay(found.day), words } };
        return [
          {
            // The words as offered, "Last week"; the chip then names the day.
            label: `${words.charAt(0).toUpperCase()}${words.slice(1)}`,
            filters,
            from: last.from,
          },
        ];
      },
    );
  }
  if (filters.kind) return [];
  return SEARCH_KINDS.map((kind) => ({
    label: KIND_LABELS[kind],
    filters: { kind },
  }));
}

/** Kinds that belong to no project, as the palette says so. */
const NO_PROJECT: Partial<Record<SearchKind, string>> = {
  mail: 'Mail has no project.',
  chat: 'Chats have no project.',
  web: 'Sites have no project.',
};

/**
 * What the palette says when a narrowed search finds nothing and the
 * filters themselves are why; undefined for the plain "Nothing found".
 */
export function narrowedEmptyText(
  { words, filters }: { words: string; filters: SearchFilters },
  { hasFolders }: { hasFolders: boolean },
): string | undefined {
  const { kind, project, after, before } = filters;
  if (kind === 'file') {
    if (after || before)
      return 'Lines in files have no date. Remove the date filter to find them.';
    if (!hasFolders)
      return 'Choose a project with linked folders, or add #project, to search its files.';
    if (words.trim().length < MIN_TEXT_QUERY)
      return `Type at least ${MIN_TEXT_QUERY} letters to search inside files.`;
    return undefined;
  }
  const noProject = kind && NO_PROJECT[kind];
  if (project && noProject) {
    return `${noProject} Remove the project filter to find them.`;
  }
  if (kind === 'web' && !words.trim() && !after && !before) {
    return 'Type words to find sites, or add after: or before: to list visits.';
  }
  return undefined;
}
