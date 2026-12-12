import type { ConversationSearchHit, Project } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { snippetParts } from '../../palette-rows.ts';
import { runTime } from '../../runs/run-time.ts';
import { projectLabel } from '../../archived-projects.ts';
import type { SearchState } from './list-search.ts';

/** Where a found conversation opens: at the message that matched, if one did. */
export interface FoundAt {
  id: string;
  messageId: number | undefined;
}

/** A snippet with its matched words marked, built without HTML. */
function snippetLine(snippet: string): HTMLElement {
  const line = el('span', { className: 'chat-item-snippet' });
  for (const part of snippetParts(snippet.replace(/\s+/g, ' '))) {
    line.append(
      part.match ? el('mark', { textContent: part.text }) : part.text,
    );
  }
  return line;
}

/**
 * What a row says under its title: the project it is in when that is
 * worth saying, and when it was active or that it is answering.
 */
export function rowMeta(
  project: Project | undefined,
  when: string,
): HTMLElement {
  return el('span', {
    className: 'chat-item-meta',
    textContent: project ? `${projectLabel(project)} · ${when}` : when,
  });
}

/** A found conversation: its title, the line that matched, its project and when it was active. */
function hitRow(
  hit: ConversationSearchHit,
  project: Project | undefined,
  openId: string | undefined,
  choose: (at: FoundAt) => void,
): HTMLLIElement {
  const row = el(
    'button',
    { type: 'button', className: 'chat-item' },
    el('span', { className: 'chat-item-title', textContent: hit.title }),
    ...(hit.snippet ? [snippetLine(hit.snippet)] : []),
    rowMeta(project, runTime(hit.updatedAt)),
  );
  row.dataset['conversationId'] = hit.id;
  row.dataset['focusKey'] = `found-${hit.id}`;
  row.setAttribute('aria-current', String(hit.id === openId));
  row.addEventListener('click', () =>
    choose({ id: hit.id, messageId: hit.messageId ?? undefined }),
  );
  return el('li', {}, row);
}

/** What the found list says above its rows, or in place of them. */
export function foundText(state: SearchState): string {
  switch (state.kind) {
    case 'off':
      return '';
    case 'searching':
      return 'Searching…';
    case 'failed':
      return 'The search did not work.';
    case 'found': {
      const count = state.hits.length;
      if (count === 0) return `No conversation matches “${state.words}”.`;
      return count === 1
        ? '1 conversation found'
        : `${count} conversations found`;
    }
  }
}

/**
 * The rows for a search: the conversations found, or a line saying why
 * there are none, with Try again after a failure.
 */
export function foundRows(
  state: SearchState,
  {
    openId,
    projectOf,
    choose,
    retry,
  }: {
    openId: string | undefined;
    /** The project a conversation is in, to name on its row. */
    projectOf(id: string | null): Project | undefined;
    choose(at: FoundAt): void;
    retry(): void;
  },
): HTMLLIElement[] {
  if (state.kind === 'found' && state.hits.length > 0)
    return state.hits.map((hit) =>
      hitRow(hit, projectOf(hit.projectId), openId, choose),
    );
  if (state.kind !== 'failed') return [];
  const again = button('Try again', retry, { className: 'quiet small' });
  again.dataset['focusKey'] = 'search-again';
  return [el('li', { className: 'chat-list-note' }, again)];
}
