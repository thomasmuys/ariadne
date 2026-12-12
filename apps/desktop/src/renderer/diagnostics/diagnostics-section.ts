import {
  MAX_DIAGNOSTIC_SEARCH,
  type DiagnosticEntry,
  type DiagnosticFilter,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import { errorText } from '../error-text.ts';
import { labelled } from '../picker/choices.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import {
  entriesText,
  entryRow,
  SHOW_LABELS,
  type ShowChoice,
} from './entry-row.ts';
import { latestAnswer } from '../latest-answer.ts';
import {
  createResourcesTable,
  RESOURCES_HEADING_ID,
} from '../resources/resources-table.ts';

type DiagnosticsApi = Pick<
  AriadneBridge,
  'call' | 'copyDiagnostics' | 'exportDiagnostics' | 'resources'
>;

/** Entries one page lists; Show older adds the next page. */
const PAGE = 100;
/** How long typing pauses before the search runs. */
const SEARCH_DELAY_MS = 250;
const ALL_SOURCES = '';
/** What Show starts at: warnings and errors. */
const DEFAULT_SHOW: ShowChoice = 'warning';
/** Show's choices, in the order the picker lists them. */
const SHOW_CHOICES: readonly ShowChoice[] = [
  'error',
  'warning',
  'slow',
  'info',
];

/** What a Show choice asks the log for: Slow lists slow entries of any level. */
function showFilter(show: ShowChoice): DiagnosticFilter {
  return show === 'slow' ? { level: 'info', kind: 'slow' } : { level: show };
}

/** What stands in for an empty list. */
function emptyText(filter: DiagnosticFilter): string {
  if (filter.kind === 'slow' && !filter.source && !filter.search)
    return 'Nothing was slow in the last week.';
  return filter.source || filter.search || filter.level !== DEFAULT_SHOW
    ? 'Nothing matches these filters in the last week.'
    : 'Nothing has been logged in the last week.';
}

/** The line above the list: how many entries it shows. */
function statusText(count: number, more: boolean): string {
  if (count === 0) return '';
  const entries = count === 1 ? '1 entry' : `${count} entries`;
  return `${entries}${more ? ' so far' : ''}, newest first.`;
}

/** A labelled picker in the filters row. */
function filterField(label: string, picker: Picker, id: string): HTMLElement {
  picker.id = id;
  const name = el('label', { textContent: label });
  name.htmlFor = id;
  return el('div', { className: 'settings-field' }, name, picker);
}

/**
 * The drawn section: Memory and CPU, then the log's filters, actions, list
 * and status line.
 */
function drawParts(root: HTMLElement, read: DiagnosticsApi['resources']) {
  const resources = createResourcesTable(read);
  const level = createPicker({
    className: 'field',
    choices: labelled(SHOW_CHOICES, SHOW_LABELS),
    value: DEFAULT_SHOW,
  });
  const source = createPicker({ className: 'field' });
  const search = el('input', {
    className: 'field diagnostics-search',
    type: 'search',
    placeholder: 'Search messages and details',
    maxLength: MAX_DIAGNOSTIC_SEARCH,
  });
  search.setAttribute('aria-label', 'Search diagnostics');
  const status = el('p', { className: 'settings-intro diagnostics-status' });
  status.setAttribute('aria-live', 'polite');
  const list = el('ul', { className: 'diagnostics-list' });
  const empty = createEmptyState({ text: '', hidden: true });
  const older = el('button', {
    type: 'button',
    className: 'diagnostics-older',
    textContent: 'Show older',
    hidden: true,
  });
  const actions = el('div', { className: 'settings-actions' });
  root.append(
    resources.element,
    el('h3', { className: 'settings-subhead', textContent: 'Log' }),
    el(
      'div',
      { className: 'diagnostics-filters' },
      filterField('Show', level, 'diagnostics-level'),
      filterField('Source', source, 'diagnostics-source'),
      search,
    ),
    actions,
    status,
    empty.element,
    list,
    older,
  );
  return {
    resources,
    level,
    source,
    search,
    status,
    list,
    empty,
    older,
    actions,
  };
}

/**
 * Settings > Diagnostics: the log of what went wrong in the host, the app
 * and its windows, newest first, with filters, search, each entry's
 * details, and Copy and Export.
 */
export function createDiagnostics(
  root: HTMLElement,
  api: DiagnosticsApi,
  connectedAtStart = true,
): { show(): void; hide(): void; setConnected(connected: boolean): void } {
  const parts = drawParts(root, () => api.resources());
  let entries: DiagnosticEntry[] = [];
  let more = false;
  /** Entries the user opened, kept open across a reload. */
  const opened = new Set<string>();
  let shown = false;
  /** Every new list drops the one on its way. */
  const loads = latestAnswer(() => shown);
  let connected = connectedAtStart;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const copy = (text: string) =>
    void api.copyDiagnostics(text).then(
      () => say('Copied.'),
      (error: unknown) => say(errorText(error)),
    );
  const say = (text: string) => (parts.status.textContent = text);

  function filter(): DiagnosticFilter {
    const query = parts.search.value.trim();
    return {
      ...showFilter(parts.level.value as ShowChoice),
      ...(parts.source.value ? { source: parts.source.value } : {}),
      ...(query ? { search: query } : {}),
    };
  }

  function draw(): void {
    parts.list.replaceChildren(
      ...entries.map((entry) =>
        entryRow(entry, {
          open: opened.has(entry.id),
          onToggle: (open) =>
            open ? opened.add(entry.id) : opened.delete(entry.id),
          copy,
        }),
      ),
    );
    parts.older.hidden = !more;
    parts.empty.say(emptyText(filter()));
    parts.empty.show(entries.length === 0);
    say(statusText(entries.length, more));
  }

  function setSources(sources: readonly string[]): void {
    const current = parts.source.value;
    // A source picked before its entries aged out stays pickable.
    const known =
      current !== ALL_SOURCES && !sources.includes(current)
        ? [...sources, current]
        : sources;
    parts.source.setChoices([
      { value: ALL_SOURCES, text: 'All sources' },
      ...known.map((name) => ({ value: name, text: name })),
    ]);
    parts.source.value = current;
  }

  /** Lists the newest entries that match, or the page after the last one. */
  function load(next = false): void {
    if (!connected) {
      say("Ariadne's background service is not connected.");
      return;
    }
    // Every load, Show older too, drops answers to the loads before it.
    const asked = loads.ask();
    const after = next ? entries.at(-1)?.id : undefined;
    void api
      .call('diagnostics.list', {
        ...filter(),
        limit: PAGE,
        ...(after ? { after } : {}),
      })
      .then(
        (page) => {
          if (asked.stale()) return;
          entries = next ? [...entries, ...page.entries] : page.entries;
          more = page.more;
          setSources(page.sources);
          draw();
        },
        (error: unknown) => {
          if (!asked.stale()) say(errorText(error));
        },
      );
  }

  parts.actions.append(
    button('Refresh', () => load()),
    button('Copy shown', () => copy(entriesText(entries))),
    button('Export…', () => {
      void api.exportDiagnostics(filter()).then(
        (count) =>
          count !== undefined &&
          say(`Exported ${count === 1 ? '1 entry' : `${count} entries`}.`),
        (error: unknown) => say(errorText(error)),
      );
    }),
  );
  parts.level.addEventListener('change', () => load());
  parts.source.addEventListener('change', () => load());
  parts.search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => load(), SEARCH_DELAY_MS);
  });
  parts.older.addEventListener('click', () => load(true));
  setSources([]);

  return {
    show() {
      shown = true;
      parts.resources.show();
      load();
    },
    hide() {
      shown = false;
      parts.resources.hide();
      loads.drop();
      clearTimeout(searchTimer);
    },
    setConnected(now) {
      const back = now && !connected;
      connected = now;
      if (back && shown) load();
    },
  };
}

/** Settings > Diagnostics. */
export const diagnosticsSection: SettingsSection = {
  id: 'diagnostics',
  label: 'Diagnostics',
  group: 'Ariadne',
  description:
    'What Ariadne uses of your computer now, and what went wrong or was slow over the last week, newest first. Secrets and the text of your pages and mail are left out of the log.',
  keywords: [
    'logs',
    'events',
    'errors',
    'problems',
    'troubleshooting',
    'slow',
    'performance',
    'memory',
    'cpu',
  ],
  settings: [
    {
      label: 'Memory and CPU',
      help: 'What each part of Ariadne uses of your computer now.',
      keywords: [
        'ram',
        'gpu',
        'graphics',
        'processor',
        'task manager',
        'resources',
      ],
      anchor: RESOURCES_HEADING_ID,
    },
    {
      label: 'Problems shown',
      help: 'Which problems the list shows: warnings and errors, or everything.',
      keywords: ['level', 'filter'],
      anchor: 'diagnostics-level',
    },
  ],
  mount(root, { api, connected, commands, open }) {
    commands.add({
      id: 'resources.show',
      title: 'Show memory and CPU use',
      keywords: ['ram', 'gpu', 'processor', 'task manager', 'resources'],
      run: () => {
        open('diagnostics');
        document.getElementById(RESOURCES_HEADING_ID)?.focus();
      },
    });
    return createDiagnostics(root, api, connected());
  },
};
