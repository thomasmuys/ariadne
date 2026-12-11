import {
  UsageFilter,
  usageToolName,
  type UsageChoices,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { PickerChoice } from '../picker/choices.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import { segmented } from './segmented.ts';

/*
 * The Usage view's filters: Everywhere or Ariadne only (while use outside
 * Ariadne counts), a Project, Tool and Account picker on the row under the
 * header, each offering what spent over the range, and Clear.
 */

/** Where the counted work was done: anywhere on this computer, or in Ariadne. */
export type SourceChoice = 'everywhere' | 'ariadne';
const SOURCE_CHOICES: readonly SourceChoice[] = ['everywhere', 'ariadne'];
const SOURCE_NAMES: Record<SourceChoice, string> = {
  everywhere: 'Everywhere',
  ariadne: 'Ariadne only',
};

/** `filter` counting work done `where`. */
export function withSource(
  filter: UsageFilter,
  where: SourceChoice,
): UsageFilter {
  const next: UsageFilter = { ...filter };
  delete next.source;
  return where === 'ariadne' ? { ...next, source: 'ariadne' } : next;
}

/** What a filter can pick: a tool, a project or an account. */
export type FilterKind = 'project' | 'tool' | 'account';
const FILTER_KINDS: readonly FilterKind[] = ['project', 'tool', 'account'];

const LABELS: Record<FilterKind, string> = {
  project: 'Project',
  tool: 'Tool',
  account: 'Account',
};

const ALL: Record<FilterKind, string> = {
  project: 'All projects',
  tool: 'All tools',
  account: 'All accounts',
};

/** A picker's values for all, and for none (No project, Unknown account). */
const ANY = 'all';
const NONE = 'none';

/** The filter `stored` holds, or none when it can't be read. */
export function parseFilter(stored: string | null): UsageFilter {
  if (!stored) return {};
  try {
    const parsed = UsageFilter.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : {};
  } catch {
    // Not JSON: start unfiltered.
    return {};
  }
}

/**
 * Whether `filter` picks anything less than everything; where the work was
 * done only while use `outside` Ariadne counts.
 */
export function isFiltered(filter: UsageFilter, outside = true): boolean {
  return (
    FILTER_KINDS.some((kind) => filter[kind] !== undefined) ||
    (outside && filter.source !== undefined)
  );
}

/** A picker's value for what `filter` has for `kind`. */
export function filterValue(filter: UsageFilter, kind: FilterKind): string {
  const value = filter[kind];
  return value === undefined ? ANY : (value ?? NONE);
}

/** `filter` with `kind` set to what the picker's `value` stands for. */
export function withFilter(
  filter: UsageFilter,
  kind: FilterKind,
  value: string,
): UsageFilter {
  const next: UsageFilter = { ...filter };
  delete next[kind];
  if (value === ANY) return next;
  const candidate = UsageFilter.safeParse({
    ...next,
    [kind]: value === NONE ? null : value,
  });
  return candidate.success ? candidate.data : next;
}

/** What each picker offers: all, then what the host listed. */
export function filterChoices(
  choices: UsageChoices,
  kind: FilterKind,
): PickerChoice[] {
  const listed =
    kind === 'tool'
      ? choices.tools.map((tool) => ({
          value: tool,
          text: usageToolName(tool),
        }))
      : choices[kind === 'project' ? 'projects' : 'accounts'].map((choice) => ({
          value: choice.id ?? NONE,
          text: choice.name,
        }));
  return [{ value: ANY, text: ALL[kind] }, ...listed];
}

export interface UsageFilters {
  readonly element: HTMLElement;
  readonly pickers: Record<FilterKind, Picker>;
  readonly clear: HTMLButtonElement;
  /**
   * Shows what `choices` offer, with `filter` picked; Everywhere or Ariadne
   * only while use `outside` Ariadne counts.
   */
  show(
    choices: UsageChoices | undefined,
    filter: UsageFilter,
    outside: boolean,
  ): void;
}

export function createUsageFilters(on: {
  change(kind: FilterKind, value: string): void;
  source(where: SourceChoice): void;
  clear(): void;
}): UsageFilters {
  const source = segmented(
    'Count work done',
    SOURCE_CHOICES,
    SOURCE_NAMES,
    (where) => on.source(where),
  );
  source.group.classList.add('usage-source');
  source.group.title =
    'Count Claude Code and Codex work done anywhere on this computer, or only in Ariadne';
  const pickers = Object.fromEntries(
    FILTER_KINDS.map((kind) => {
      const picker = createPicker({
        className: 'field small usage-filter-picker',
        choices: [{ value: ANY, text: ALL[kind] }],
        value: ANY,
      });
      picker.addEventListener('change', () => on.change(kind, picker.value));
      return [kind, picker];
    }),
  ) as Record<FilterKind, Picker>;
  const clear = button('Clear', () => on.clear(), {
    className: 'quiet small',
    title: 'Show usage of every project, tool and account',
  });
  const element = el(
    'div',
    { className: 'usage-filters' },
    source.group,
    ...FILTER_KINDS.map((kind) =>
      el(
        'label',
        { className: 'usage-filter' },
        el('span', {
          className: 'usage-filter-name',
          textContent: LABELS[kind],
        }),
        pickers[kind],
      ),
    ),
    clear,
  );
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Filters');
  return {
    element,
    pickers,
    clear,
    show(choices, filter, outside) {
      source.group.hidden = !outside;
      source.mark(filter.source === 'ariadne' ? 'ariadne' : 'everywhere');
      for (const kind of FILTER_KINDS) {
        const picker = pickers[kind];
        if (choices) picker.setChoices(filterChoices(choices, kind));
        picker.value = filterValue(filter, kind);
      }
      clear.hidden = !isFiltered(filter, outside);
    },
  };
}
