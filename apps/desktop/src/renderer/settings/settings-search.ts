import { commandHits } from '../palette.ts';
import { keyLabel, type CommandRegistry } from '../commands/registry.ts';
import { button, el } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import type { SettingEntry, SettingsSection } from './settings-section.ts';

/** Longest search Settings reads; the rest of a paste is ignored. */
export const MAX_SETTINGS_QUERY = 100;
/** Most words a search matches on, so a long paste stays cheap. */
const MAX_WORDS = 8;
/** Most Ctrl+K commands offered when no setting matches. */
const MAX_COMMANDS = 4;

/**
 * Text as search compares it: lower case, with typographic apostrophes as
 * typed ones, so `agents'` finds "Agents’ sign-ins". Keeps the length of
 * most text, which highlighting relies on (`marked` checks).
 */
const fold = (text: string) => text.toLowerCase().replace(/[‘’]/g, "'");

/** The words of a search, folded, without repeats. */
export function searchWords(query: string): string[] {
  const words = fold(query.slice(0, MAX_SETTINGS_QUERY))
    .split(/\s+/)
    .filter(Boolean);
  return [...new Set(words)].slice(0, MAX_WORDS);
}

/** A row of the results: a whole section, or one setting in it. */
export interface SettingHit {
  section: SettingsSection;
  /** The setting, or undefined for the section itself. */
  setting?: SettingEntry;
  /** The setting's label, or the section's. */
  title: string;
  /** Where it lives: the section's label, or the group's for a section. */
  where: string;
  /** Its help text or the section's description; empty for none. */
  help: string;
}

/**
 * How well a row matched, lowest best: every word in its title, then in its
 * help text, then anywhere. A section's description sums up all its
 * settings, so it counts like keywords, and at the same rank a setting
 * comes before a section: `cookies` finds the setting before Browser.
 */
function rank(
  hit: SettingHit,
  words: readonly string[],
  extra: string,
): number {
  const has = (text: string) => words.every((word) => text.includes(word));
  const title = fold(hit.title);
  const own = hit.setting ? 0 : 1;
  if (has(title)) return own;
  const help = hit.setting ? fold(hit.help) : '';
  if (has(`${title} ${help}`)) return 2 + own;
  return has(`${title} ${fold(hit.help)} ${fold(extra)}`) ? 4 + own : -1;
}

/** Each section and the settings it declares, as rows. */
function rows(section: SettingsSection): { hit: SettingHit; extra: string }[] {
  const own = {
    hit: {
      section,
      title: section.label,
      where: section.group,
      help: section.description ?? '',
    },
    extra: (section.keywords ?? []).join(' '),
  };
  return [
    own,
    ...(section.settings ?? []).map((setting) => ({
      hit: {
        section,
        setting,
        title: setting.label,
        where: section.label,
        help: setting.help ?? '',
      },
      // A setting is found by its section's name too: "browser downloads".
      extra: [section.label, ...(setting.keywords ?? [])].join(' '),
    })),
  ];
}

/**
 * The sections and settings that match every word of `query` (by label,
 * help text and keywords), best first, in sidebar order otherwise. An
 * empty search matches nothing.
 */
export function findSettings(
  sections: readonly SettingsSection[],
  query: string,
): SettingHit[] {
  const words = searchWords(query);
  if (words.length === 0) return [];
  return sections
    .flatMap(rows)
    .map(({ hit, extra }) => ({ hit, rank: rank(hit, words, extra) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ hit }) => hit);
}

/** The stretches of `text` that hold one of `words`, merged and in order. */
export function matchSpans(
  text: string,
  words: readonly string[],
): [number, number][] {
  const folded = fold(text);
  // A letter whose lower case is longer would shift every mark after it.
  if (folded.length !== text.length) return [];
  const spans: [number, number][] = [];
  for (const word of words) {
    let at = folded.indexOf(word);
    while (at >= 0) {
      spans.push([at, at + word.length]);
      at = folded.indexOf(word, at + word.length);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return merged;
}

/** `text` with the stretches that match `words` in `mark` elements. */
function marked(text: string, words: readonly string[]): (Node | string)[] {
  const parts: (Node | string)[] = [];
  let from = 0;
  for (const [start, end] of matchSpans(text, words)) {
    if (start > from) parts.push(text.slice(from, start));
    parts.push(el('mark', { textContent: text.slice(start, end) }));
    from = end;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

export interface SettingsSearchOptions {
  sections: readonly SettingsSection[];
  commands: CommandRegistry;
  mac: boolean;
  /**
   * A search started (true) or was cleared (false). `restore` is false when
   * the search was cleared to open something, so the section shown before
   * need not load again.
   */
  onSearching(searching: boolean, restore: boolean): void;
  /** The user chose a row; the search is cleared first. */
  open(hit: SettingHit): void;
}

export interface SettingsSearch {
  /** The search box, for the view's header. */
  readonly field: HTMLInputElement;
  /** The results, shown in place of the sections while searching. */
  readonly results: HTMLElement;
  /** Whether a search is in force. */
  readonly searching: boolean;
  /** Takes the keyboard to the box, with its text selected. */
  focus(): void;
  /**
   * Empties the box and shows the sections again; with `restore` false the
   * caller shows a section itself.
   */
  clear(restore?: boolean): void;
}

/**
 * The search at the top of Settings: as the user types, the sections give
 * way to the settings that match, with the matching words marked. Up and
 * Down move through them, Enter or a click opens one, Escape clears.
 */
export function createSettingsSearch(
  options: SettingsSearchOptions,
): SettingsSearch {
  const parts = searchParts(options.mac);
  const { field, list, empty, status, box, element } = parts;
  let searching = false;

  function update(restore = true): void {
    const query = field.value;
    const words = searchWords(query);
    const now = words.length > 0;
    if (now !== searching) {
      searching = now;
      box.hidden = !now;
      options.onSearching(now, restore);
    }
    const hits = now ? findSettings(options.sections, query) : [];
    list.replaceChildren(...hits.map((hit) => hitRow(hit, words, choose)));
    list.hidden = hits.length === 0;
    empty.element.hidden = !now || hits.length > 0;
    if (now && hits.length === 0)
      showNoMatch(query.trim().slice(0, MAX_SETTINGS_QUERY));
    status.textContent = !now ? '' : countText(hits.length);
  }

  /** Says nothing matched, and offers the Ctrl+K commands that do. */
  function showNoMatch(query: string): void {
    empty.say(`No settings match “${query}”.`);
    const palette = keyLabel('k', options.mac);
    const found = commandHits(query, options.commands.list(), options.mac)
      .filter((hit) => !hit.id.startsWith('settings.'))
      .slice(0, MAX_COMMANDS);
    parts.commandsNote.textContent = found.length
      ? `These commands from the ${palette} palette match:`
      : `Press ${palette} to search pages, tasks, mail and every command.`;
    parts.commandList.replaceChildren(
      ...found.map((hit) =>
        el(
          'li',
          {},
          button(hit.title, () => {
            clear();
            // The button is gone: a command that moves no focus leaves it here.
            field.focus();
            options.commands.run(hit.id);
          }),
        ),
      ),
    );
    parts.commandList.hidden = found.length === 0;
  }

  function choose(hit: SettingHit): void {
    clear(false);
    options.open(hit);
  }

  function clear(restore = true): void {
    if (field.value === '' && !searching) return;
    field.value = '';
    update(restore);
  }

  field.addEventListener('input', () => update());
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && field.value !== '') {
      event.preventDefault();
      event.stopPropagation();
      clear();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      buttonsIn(box)[0]?.focus();
    } else if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      // The first setting found, or the first command offered.
      buttonsIn(box)[0]?.click();
    }
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clear();
      field.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = stepFocus(box, event.key === 'ArrowDown' ? 1 : -1);
    (next ?? field).focus();
  });

  return {
    field,
    results: element,
    get searching() {
      return searching;
    },
    focus() {
      field.focus();
      field.select();
    },
    clear,
  };
}

/** The box, and what shows under the header while searching. */
function searchParts(mac: boolean) {
  const field = el('input', {
    type: 'search',
    className: 'field settings-search',
    placeholder: 'Search settings',
    maxLength: MAX_SETTINGS_QUERY,
    autocomplete: 'off',
    spellcheck: false,
  });
  field.setAttribute('aria-label', 'Search settings');
  field.title = `Search settings (${mac ? '⌘F' : 'Ctrl F'})`;
  field.setAttribute('aria-keyshortcuts', mac ? 'Meta+F' : 'Control+F');
  field.setAttribute('aria-controls', 'settings-results');
  const list = el('ul', { className: 'settings-hits', hidden: true });
  list.setAttribute('aria-label', 'Matching settings');
  const commandsNote = el('p', { className: 'settings-hits-note' });
  const commandList = el('ul', { className: 'settings-hit-commands' });
  const empty = createEmptyState({ text: '', hidden: true });
  empty.element.append(commandsNote, commandList);
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  const box = el(
    'div',
    { className: 'settings-results', id: 'settings-results', hidden: true },
    list,
    empty.element,
  );
  // The count is said even while the results are hidden, as they clear.
  const element = el('div', {}, box, status);
  return {
    field,
    list,
    empty,
    commandsNote,
    commandList,
    status,
    box,
    element,
  };
}

/** One result: what it is, where it lives, and its help, words marked. */
function hitRow(
  hit: SettingHit,
  words: readonly string[],
  choose: (hit: SettingHit) => void,
): HTMLLIElement {
  const row = button('', () => choose(hit), { className: 'settings-hit' });
  row.append(
    el(
      'span',
      { className: 'settings-hit-title' },
      ...marked(hit.title, words),
    ),
    el('span', { className: 'settings-hit-where', textContent: hit.where }),
  );
  if (hit.help) {
    row.append(
      el(
        'span',
        { className: 'settings-hit-help' },
        ...marked(hit.help, words),
      ),
    );
  }
  return el('li', {}, row);
}

function countText(count: number): string {
  if (count === 0) return 'No settings match.';
  return count === 1 ? '1 setting matches.' : `${count} settings match.`;
}

const buttonsIn = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('ul:not([hidden]) button'),
];

/** The button `step` away from the focused one; undefined past the first. */
function stepFocus(
  root: HTMLElement,
  step: 1 | -1,
): HTMLButtonElement | undefined {
  const all = buttonsIn(root);
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return all[0];
  return all[Math.min(at + step, all.length - 1)];
}
