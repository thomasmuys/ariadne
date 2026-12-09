import {
  MATCH_END,
  MATCH_START,
  type Page,
  type PageSearchHit,
  type Task,
} from '@ariadne/contracts';

/** One row in the palette: a page, or a task with its key. */
export interface PaletteHit {
  kind: 'page' | 'task';
  id: string;
  title: string;
  /** Matched text with markers from the host, for pages. */
  snippet: string;
  /** The task's key, such as `T-3`. */
  key?: string;
}

export const pageHit = (hit: PageSearchHit): PaletteHit => ({
  kind: 'page',
  ...hit,
});

const taskHit = (task: Task): PaletteHit => ({
  kind: 'task',
  id: task.id,
  title: task.title,
  snippet: '',
  key: task.key,
});

/** Most tasks the palette lists for words found in their titles. */
export const MAX_TASK_HITS = 5;

/**
 * Tasks that match `query`: the task whose key it is (`T-3`, `t3`), then
 * up to `MAX_TASK_HITS` tasks with every typed word in their title, open
 * ones before done ones.
 */
export function matchTasks(query: string, tasks: readonly Task[]): Task[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const keyed = /^t-?(\d+)$/.exec(text);
  const byKey = keyed
    ? tasks.find((task) => task.key === `T-${Number(keyed[1])}`)
    : undefined;
  const words = text.split(/\s+/);
  const byTitle = tasks
    .filter((task) => task !== byKey)
    .filter((task) => {
      const title = task.title.toLowerCase();
      return words.every((word) => title.includes(word));
    })
    .sort(
      (a, b) =>
        Number(a.status === 'done') - Number(b.status === 'done') ||
        b.updatedAt.localeCompare(a.updatedAt),
    )
    .slice(0, MAX_TASK_HITS);
  return byKey ? [byKey, ...byTitle] : byTitle;
}

/** Puts the tasks that match `query` before the pages the host found. */
export function withTaskHits(
  query: string,
  tasks: readonly Task[],
  pages: readonly PaletteHit[],
): PaletteHit[] {
  return [...matchTasks(query, tasks).map(taskHit), ...pages];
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

export interface PaletteOptions {
  root: HTMLElement;
  input: HTMLInputElement;
  list: HTMLUListElement;
  search(query: string): Promise<PaletteHit[]>;
  recent(): PaletteHit[];
  open(hit: PaletteHit): void;
  onError(error: unknown): void;
}

/** The Ctrl+K finder for pages and tasks. */
export function createPalette(options: PaletteOptions): {
  show(): void;
  hide(): void;
} {
  const { root, input, list } = options;
  let hits: PaletteHit[] = [];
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
        item.dataset.kind = hit.kind;
        if (hit.key) {
          const key = document.createElement('span');
          key.className = 'hit-key';
          key.textContent = hit.key;
          item.append(key);
        }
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
    empty.setAttribute('role', 'presentation');
    if (hits.length === 0) {
      empty.textContent = input.value.trim() ? 'Nothing found' : 'No pages yet';
      list.append(empty);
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
  const runSearch = (query: string, mine: number): Promise<boolean> =>
    options.search(query).then(
      (found) => {
        // A newer query was typed, or the palette closed, while this one ran.
        if (mine !== sequence) return false;
        hits = found;
        active = 0;
        render();
        return true;
      },
      (error: unknown) => {
        if (mine === sequence) options.onError(error);
        return false;
      },
    );

  const update = () => {
    clearTimeout(timer);
    running = undefined;
    const query = input.value;
    const mine = ++sequence;
    if (!query.trim()) {
      hits = options.recent();
      active = 0;
      render();
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      running = runSearch(query, mine);
    }, 80);
  };

  /** Opens the active hit, waiting for results of what was just typed. */
  const chooseActive = () => {
    const mine = sequence;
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
      if (fresh && mine === sequence && !root.hidden) choose(active);
    });
  };

  const choose = (index: number) => {
    const hit = hits[index];
    if (!hit) return;
    hide(false);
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
