import { MATCH_END, MATCH_START } from '@ariadne/contracts';
import { prependIcon } from './page-icons/icon-label.ts';
import type { PaletteHit } from './palette.ts';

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
export function hitItem(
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
  // mousedown, so the input keeps focus until the page opens.
  item.addEventListener('mousedown', (event) => {
    event.preventDefault();
    choose(index);
  });
  return item;
}
