import type { AttachedItemKind } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { makeCombobox, showComboboxOpen } from '../../combobox/combobox.ts';
import { el } from '../../dom.ts';
import { latestAnswer } from '../../latest-answer.ts';

/** A page, task or conversation the menu offers, or a shared file. */
export type MentionHit =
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
): { start: number; query: string } | undefined {
  const before = text.slice(Math.max(0, caret - MAX_QUERY - 1), caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return undefined;
  const start = caret - before.length + at;
  const query = text.slice(start + 1, caret);
  if (/[\r\n]/.test(query) || query.startsWith(' ')) return undefined;
  if (start > 0 && !/\s/.test(text[start - 1] ?? '')) return undefined;
  return { start, query };
}

/** The `@word` at the caret, when nothing is selected. */
function mentionAtCaret(
  input: HTMLTextAreaElement,
): { start: number; query: string } | undefined {
  return input.selectionStart === input.selectionEnd
    ? mentionAt(input.value, input.selectionStart)
    : undefined;
}

const KIND_WORDS: Record<MentionHit['kind'], string> = {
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

/**
 * The `@` menu of the question box: typing `@` and words lists matching
 * pages, tasks and conversations, and in a project the files of its shared
 * folder whose names match; the arrows move, Enter or Tab picks, Escape
 * closes. Picking takes the `@words` out of the box and attaches the item.
 * Enter before the latest search answers picks from that answer.
 */
export function createMentionMenu({
  api,
  input,
  pick,
  projectId = () => undefined,
}: {
  api: Pick<AriadneBridge, 'call'>;
  input: HTMLTextAreaElement;
  pick(hit: MentionHit): void;
  /** The chat's project, whose shared files `@` offers too. */
  projectId?: () => string | undefined;
}): MentionMenu {
  const list = el('ul', { className: 'menu chat-mention-menu' });
  list.id = `chat-mention-${Math.random().toString(36).slice(2)}`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Attach a page, task, conversation or file');
  list.hidden = true;
  makeCombobox(input, list.id);
  const searches = latestAnswer();
  let hits: MentionHit[] = [];
  let active = 0;
  let mention: { start: number; query: string } | undefined;
  let pending: Promise<MentionHit[] | undefined> | undefined;
  /** Words with a space that found nothing: longer ones close the menu. */
  let foundNothing: string | undefined;

  function draw(): void {
    drawHits(list, input, {
      open: mention !== undefined,
      hits,
      active,
      searching: pending !== undefined,
      choose,
    });
  }

  function search(query: string): void {
    const asked = searches.ask();
    const answer = searchItems(api, query, projectId()).then(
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
    const found = mentionAtCaret(input);
    if (!found || (foundNothing && found.query.startsWith(foundNothing))) {
      close();
      return;
    }
    foundNothing = undefined;
    if (found.query !== mention?.query) search(found.query);
    mention = found;
    draw();
  }

  function choose(hit: MentionHit): void {
    const at = mention;
    close();
    if (at) {
      const end = at.start + 1 + at.query.length;
      input.setRangeText('', at.start, end, 'end');
    }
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

  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('blur', () => close());

  return {
    element: list,
    key(event) {
      if (!mention || event.isComposing) return false;
      if (event.key === 'Escape') {
        close();
        return true;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (hits.length === 0) return true;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        active = (active + step + hits.length) % hits.length;
        draw();
        return true;
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        if (pending) {
          // Words with a space may be prose: Enter sends them as typed.
          if (mention.query.includes(' ')) return false;
          // The newest search decides, not the list on screen, while the
          // menu is still open on the same words.
          const at = mention;
          void pending.then((found) => {
            const first = found?.[0];
            if (first && mention === at) choose(first);
          });
          return true;
        }
        const hit = hits[active];
        if (!hit) return false;
        choose(hit);
        return true;
      }
      return false;
    },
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
    searching,
    choose,
  }: {
    open: boolean;
    hits: readonly MentionHit[];
    active: number;
    searching: boolean;
    choose(hit: MentionHit): void;
  },
): void {
  list.hidden = !open;
  showComboboxOpen(input, open);
  input.removeAttribute('aria-activedescendant');
  if (!open) return;
  if (hits.length === 0) {
    list.replaceChildren(
      el('li', {
        className: 'chat-mention-empty',
        textContent: searching ? 'Searching…' : 'Nothing found',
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
