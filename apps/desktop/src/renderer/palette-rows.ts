import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { prependIcon } from './page-icons/icon-label.ts';
import { el } from './dom.ts';
import type { PaletteHit, PaletteOptions } from './palette.ts';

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

/** Puts `marked`'s text into `into`, each matched word in a `<mark>`. */
function appendMarked(into: HTMLElement, marked: string): void {
  for (const part of snippetParts(marked)) {
    if (part.match) {
      const mark = document.createElement('mark');
      mark.textContent = part.text;
      into.append(mark);
    } else {
      into.append(part.text);
    }
  }
}

/** One result row, the `index`th; pressing it chooses that hit. */
function hitItem(
  hit: PaletteHit,
  { index, active }: { index: number; active: boolean },
  pageIcon: (id: string) => string,
  choose: (index: number, join?: boolean) => void,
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
  if (hit.titleMatch) appendMarked(title, hit.titleMatch);
  else title.textContent = hit.title || 'Untitled';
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
    appendMarked(snippet, hit.snippet);
    item.append(snippet);
  }
  if (hit.event?.callUrl) {
    // The box keeps the keyboard. An option in a listbox can't contain
    // another focusable control, so expose the same action on Alt+Enter.
    const join = el(
      'span',
      { className: 'hit-join', title: 'Join call (Alt+Enter)' },
      'Join ',
      el('kbd', { textContent: 'Alt+Enter' }),
    );
    join.setAttribute('aria-hidden', 'true');
    item.setAttribute(
      'aria-description',
      'Event. Press Alt+Enter to join the call.',
    );
    join.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choose(index, true);
    });
    item.append(join);
  }
  // mousedown, so the input keeps focus until the page opens.
  item.addEventListener('mousedown', (event) => {
    event.preventDefault();
    choose(index);
  });
  return item;
}

/**
 * Rows as the list holds them: those under a heading (Recent, Suggested)
 * in a group named by it, so screen readers say it too; others as they are.
 */
function grouped(
  hits: readonly PaletteHit[],
  rows: readonly HTMLLIElement[],
): HTMLLIElement[] {
  const items: HTMLLIElement[] = [];
  let group: HTMLUListElement | undefined;
  hits.forEach((hit, index) => {
    const row = rows[index]!;
    const { section } = hit;
    if (!section) {
      group = undefined;
      items.push(row);
      return;
    }
    if (!group || hits[index - 1]?.section !== section) {
      const id = `palette-section-${items.length}`;
      const item = document.createElement('li');
      item.className = 'palette-section';
      item.setAttribute('role', 'group');
      item.setAttribute('aria-labelledby', id);
      const heading = document.createElement('div');
      heading.id = id;
      heading.className = 'palette-heading';
      // The group says its name; the text alone would say it twice.
      heading.setAttribute('aria-hidden', 'true');
      heading.textContent = section;
      group = document.createElement('ul');
      group.setAttribute('role', 'presentation');
      item.append(heading, group);
      items.push(item);
    }
    group.append(row);
  });
  return items;
}

export function renderResults(
  options: PaletteOptions,
  { hits, active, note }: { hits: PaletteHit[]; active: number; note: string },
  emptyText: () => string,
  choose: (index: number, join?: boolean) => void,
): void {
  const { list, input } = options;
  const rows = hits.map((hit, index) =>
    hitItem(hit, { index, active: index === active }, options.pageIcon, choose),
  );
  list.replaceChildren(...grouped(hits, rows));
  const empty = document.createElement('li');
  empty.className = 'palette-empty';
  empty.setAttribute('role', 'presentation');
  if (hits.length === 0 && !note) {
    empty.textContent = emptyText();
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
    list
      .querySelector(`#palette-hit-${active}`)
      ?.scrollIntoView({ block: 'nearest' });
  } else {
    input.removeAttribute('aria-activedescendant');
  }
}
