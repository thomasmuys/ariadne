import {
  MATCH_END,
  MATCH_START,
  type Page,
  type PageSearchHit,
} from '@ariadne/contracts';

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
export function recentPages(pages: Page[], count = 8): PageSearchHit[] {
  return [...pages]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, count)
    .map((page) => ({ id: page.id, title: page.title, snippet: '' }));
}

export interface PaletteOptions {
  root: HTMLElement;
  input: HTMLInputElement;
  list: HTMLUListElement;
  search(query: string): Promise<PageSearchHit[]>;
  recent(): PageSearchHit[];
  open(id: string): void;
  onError(error: unknown): void;
}

/** The Ctrl+K page finder. Returns a function that shows it. */
export function createPalette(options: PaletteOptions): {
  show(): void;
  hide(): void;
} {
  const { root, input, list } = options;
  let hits: PageSearchHit[] = [];
  let active = 0;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let returnFocus: HTMLElement | null = null;

  const render = () => {
    list.replaceChildren(
      ...hits.map((hit, index) => {
        const item = document.createElement('li');
        item.id = `palette-hit-${index}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        const title = document.createElement('span');
        title.className = 'hit-title';
        title.textContent = hit.title || 'Untitled';
        item.append(title);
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
      }),
    );
    const empty = document.createElement('li');
    empty.className = 'palette-empty';
    if (hits.length === 0) {
      empty.textContent = input.value.trim()
        ? 'No pages found'
        : 'No pages yet';
      list.append(empty);
    }
    if (hits.length > 0) {
      input.setAttribute('aria-activedescendant', `palette-hit-${active}`);
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const update = () => {
    clearTimeout(timer);
    const query = input.value;
    const mine = ++sequence;
    if (!query.trim()) {
      hits = options.recent();
      active = 0;
      render();
      return;
    }
    timer = setTimeout(() => {
      options
        .search(query)
        .then((found) => {
          // A newer query was typed while this one ran.
          if (mine !== sequence) return;
          hits = found;
          active = 0;
          render();
        })
        .catch(options.onError);
    }, 80);
  };

  const choose = (index: number) => {
    const hit = hits[index];
    if (!hit) return;
    hide(false);
    options.open(hit.id);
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
    sequence++;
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
      choose(active);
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
