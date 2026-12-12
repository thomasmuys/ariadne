import type { PromptLibrary } from '../prompt-library.ts';
import { insertPrompt } from './insert-prompt.ts';
import type {
  AssistantChoice,
  AssistantPrompt,
  AttachedItemKind,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { makeCombobox, showComboboxOpen } from '../../combobox/combobox.ts';
import { el, uniqueId } from '../../dom.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** A page, task or conversation the menu offers, or a shared file. */
type MentionHit =
  | {
      kind: AttachedItemKind;
      id: string;
      /** A task's starts with its key. */
      title: string;
    }
  | {
      /** A file in the project's shared folder (#1183). */
      kind: 'shared';
      /** Its full path. */
      id: string;
      /** Its place in the shared folder, such as `reports/summary.md`. */
      title: string;
      name: string;
      /** The project it was found in. */
      projectId: string;
    };

type Suggestion =
  MentionHit | { kind: 'prompt'; title: string; prompt: AssistantPrompt };

export interface PromptOptions {
  library: PromptLibrary;
  pick(ai: AssistantChoice): void;
}

/** Most hits of each kind the menu lists. */
const PER_KIND = 5;
/** Longest word after `@` the menu searches for. */
const MAX_QUERY = 80;

/**
 * The `@word` the caret is in, where `@` starts the box or follows a space:
 * where it starts and the words typed after it (spaces allowed, no new
 * line). Undefined when the caret is not in one.
 */
export function mentionAt(
  text: string,
  caret: number,
  trigger: '@' | '/' = '@',
): { start: number; query: string } | undefined {
  const before = text.slice(Math.max(0, caret - MAX_QUERY - 1), caret);
  const at = before.lastIndexOf(trigger);
  if (at < 0) return undefined;
  const start = caret - before.length + at;
  const query = text.slice(start + 1, caret);
  if (/[\r\n]/.test(query) || query.startsWith(' ')) return undefined;
  if (start > 0 && !/\s/.test(text[start - 1] ?? '')) return undefined;
  return { start, query };
}

function atCaret(
  input: HTMLTextAreaElement,
  prompts: PromptOptions | undefined,
) {
  if (input.selectionStart !== input.selectionEnd) return undefined;
  const at = mentionAt(input.value, input.selectionStart);
  const slash = prompts && mentionAt(input.value, input.selectionStart, '/');
  if (slash && (!at || slash.start > at.start))
    return { ...slash, slash: true };
  return at && { ...at, slash: false };
}

const KIND_WORDS: Record<Suggestion['kind'], string> = {
  prompt: 'Prompt',
  page: 'Page',
  task: 'Task',
  conversation: 'Chat',
  shared: 'File',
};

/** Files of the project's shared folder whose names match `query`, a few. */
async function sharedFiles(
  api: Pick<AriadneBridge, 'call'>,
  query: string,
  projectId: string | undefined,
): Promise<MentionHit[]> {
  // A name search needs a letter; a chat outside a project has no folder.
  if (projectId === undefined || query.trim() === '') return [];
  const { files } = await api.call('projectFiles.search', {
    projectId,
    query,
    sharedOnly: true,
  });
  return files.slice(0, PER_KIND).map((file) => ({
    kind: 'shared' as const,
    id: file.path,
    title: file.within,
    name: file.name,
    projectId,
  }));
}

/**
 * Pages, tasks and conversations matching `query`, a few of each, and the
 * project's shared files.
 */
async function searchItems(
  api: Pick<AriadneBridge, 'call'>,
  query: string,
  projectId: string | undefined,
): Promise<MentionHit[]> {
  const [tasks, pages, chats, files] = await Promise.allSettled([
    api.call('tasks.search', { query, limit: PER_KIND }),
    api.call('pages.search', { query, limit: PER_KIND }),
    api.call('conversations.search', { query, limit: PER_KIND }),
    sharedFiles(api, query, projectId),
  ]);
  const value = <T>(answer: PromiseSettledResult<T[]>): T[] =>
    answer.status === 'fulfilled' ? answer.value : [];
  return [
    ...value(pages).map((p) => ({
      kind: 'page' as const,
      id: p.id,
      title: p.title,
    })),
    ...value(tasks).map((t) => ({
      kind: 'task' as const,
      id: t.id,
      title: `${t.key} ${t.title}`,
    })),
    ...value(chats).map((c) => ({
      kind: 'conversation' as const,
      id: c.id,
      title: c.title,
    })),
    ...value(files),
  ];
}

export interface MentionMenu {
  readonly element: HTMLElement;
  /** Handles a key in the box; true when the menu took it. */
  key(event: KeyboardEvent): boolean;
  /** Closes the menu, dropping searches on their way. */
  close(): void;
}

interface MenuOptions {
  api: Pick<AriadneBridge, 'call'>;
  input: HTMLTextAreaElement;
  pick(hit: MentionHit): void;
  prompts?: PromptOptions | undefined;
  projectId?: () => string | undefined;
}

function suggestionList(input: HTMLTextAreaElement) {
  const list = el('ul', {
    className: 'menu chat-mention-menu',
    id: uniqueId('chat-mention'),
    role: 'listbox',
    hidden: true,
  });
  makeCombobox(input, list.id);
  return list;
}

/** One listbox for / prompts and @ attachments. Only @ goes to the host,
 * so switching to / also drops any search still on its way. */
export function createMentionMenu(options: MenuOptions): MentionMenu {
  const { api, input, pick, prompts, projectId } = options;
  const list = suggestionList(input);
  const searches = latestAnswer();
  let hits: Suggestion[] = [];
  let active = 0;
  let mention: ReturnType<typeof atCaret>;
  let pending: Promise<MentionHit[] | undefined> | undefined;
  /** Words with a space that found nothing: longer ones close the menu. */
  let foundNothing: string | undefined;

  function draw(): void {
    drawHits(list, input, {
      library: mention?.slash ? prompts?.library : undefined,
      searching: !!pending,
      open: mention !== undefined,
      hits,
      active,
      choose,
    });
  }

  function search(query: string): void {
    const asked = searches.ask();
    const answer = searchItems(api, query, projectId?.()).then(
      (found) => (asked.stale() ? undefined : found),
      () => (asked.stale() ? undefined : []),
    );
    pending = answer;
    void answer.then((found) => {
      if (!found) return;
      pending = undefined;
      if (found.length === 0 && query.includes(' ')) {
        // Most likely prose after an @, not the name of an item.
        foundNothing = query;
        close();
        return;
      }
      hits = found;
      active = 0;
      draw();
    });
  }

  function update(): void {
    const found = atCaret(input, prompts);
    if (found?.slash && prompts) {
      searches.drop();
      pending = undefined;
      mention = found;
      const query = found.query.toLowerCase();
      hits = prompts.library.items
        .filter((p) => p.name.toLowerCase().includes(query))
        .map((prompt) => ({ kind: 'prompt', title: prompt.name, prompt }));
      active = 0;
      draw();
      return;
    }
    if (!found || (foundNothing && found.query.startsWith(foundNothing))) {
      close();
      return;
    }
    foundNothing = undefined;
    if (mention?.slash) hits = [];
    if (mention?.slash || found.query !== mention?.query) search(found.query);
    mention = found;
    draw();
  }

  function choose(hit: Suggestion): void {
    const at = mention;
    if (!at || !sameTrigger(at, atCaret(input, prompts))) return close();
    close();
    if (hit.kind === 'prompt') {
      if (!prompts?.library.items.includes(hit.prompt)) return;
      insertPrompt(input, at.start, hit.prompt);
      close();
      if (hit.prompt.ai) prompts.pick(hit.prompt.ai);
      return;
    }
    const end = at.start + 1 + at.query.length;
    input.setRangeText('', at.start, end, 'end');
    pick(hit);
    input.focus();
  }

  function close(): void {
    searches.drop();
    pending = undefined;
    mention = undefined;
    hits = [];
    draw();
  }

  prompts?.library.onChange(() => {
    if (mention?.slash) update();
  });
  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('blur', () => close());

  return {
    element: list,
    key: (event) =>
      menuKey(event, {
        mention,
        hits,
        active,
        pending,
        choose,
        close,
        current: () => mention,
        caret: () => atCaret(input, prompts),
        move: (index) => {
          active = index;
          draw();
        },
      }),
    close,
  };
}

/** Draws the menu's rows, or what it is doing when it has none. */
function drawHits(
  list: HTMLUListElement,
  input: HTMLTextAreaElement,
  {
    open,
    hits,
    active,
    library,
    searching,
    choose,
  }: {
    open: boolean;
    hits: readonly Suggestion[];
    active: number;
    library: PromptLibrary | undefined;
    searching: boolean;
    choose(hit: Suggestion): void;
  },
): void {
  list.setAttribute(
    'aria-label',
    library ? 'Saved prompts' : 'Attach a page, task, conversation or file',
  );
  list.hidden = !open;
  showComboboxOpen(input, open);
  input.removeAttribute('aria-activedescendant');
  if (!open) return;
  if (hits.length === 0) {
    list.replaceChildren(
      el('li', {
        className: 'chat-mention-empty',
        textContent: library
          ? library.status ||
            (library.items.length
              ? 'No matching prompts'
              : 'Add prompts in Settings › AI')
          : searching
            ? 'Searching…'
            : 'Nothing found',
      }),
    );
    return;
  }
  list.replaceChildren(
    ...hits.map((hit, index) => {
      const row = el(
        'li',
        { className: 'menu-item', id: `${list.id}-${index}` },
        el('span', {
          className: 'chat-mention-kind',
          textContent: KIND_WORDS[hit.kind],
        }),
        el('span', {
          className: 'chat-mention-title',
          textContent: hit.title || 'Untitled',
        }),
      );
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === active));
      // Keeps the focus in the box while the pointer picks.
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => choose(hit));
      return row;
    }),
  );
  input.setAttribute('aria-activedescendant', `${list.id}-${active}`);
  list.children[active]?.scrollIntoView({ block: 'nearest' });
}

type Trigger = ReturnType<typeof atCaret>;

function sameTrigger(a: NonNullable<Trigger>, b: Trigger): boolean {
  return a.start === b?.start && a.query === b.query && a.slash === b.slash;
}

function picksSuggestion(event: KeyboardEvent): boolean {
  return event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey);
}

function menuKey(
  event: KeyboardEvent,
  menu: {
    mention: Trigger;
    hits: Suggestion[];
    active: number;
    pending: Promise<MentionHit[] | undefined> | undefined;
    current(): Trigger;
    caret(): Trigger;
    choose(hit: Suggestion): void;
    close(): void;
    move(index: number): void;
  },
): boolean {
  const { mention, hits, active, pending } = menu;
  if (!mention || event.isComposing) return false;
  if (!sameTrigger(mention, menu.caret())) {
    menu.close();
    return false;
  }
  if (event.key === 'Escape') {
    menu.close();
    return true;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (hits.length) {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      menu.move((active + step + hits.length) % hits.length);
    }
    return true;
  }
  if (!picksSuggestion(event)) return false;
  if (pending) {
    // Words with a space may be prose. Otherwise wait for the newest search.
    if (mention.query.includes(' ')) return false;
    void pending.then((found) => {
      const first = found?.[0];
      if (first && menu.current() === mention) menu.choose(first);
    });
    return true;
  }
  const hit = hits[active];
  if (!hit) return mention.slash && !mention.query && event.key === 'Enter';
  menu.choose(hit);
  return true;
}
