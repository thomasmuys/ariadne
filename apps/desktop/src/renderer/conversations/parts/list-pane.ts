import type { Conversation } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el, keepingFocus } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { runTime } from '../../runs/run-time.ts';
import { isMac } from '../../shell.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import { foundRows, foundText, type FoundAt } from './list-results.ts';
import { createListSearch } from './list-search.ts';

export interface ListPane {
  readonly element: HTMLElement;
  render(list: Conversation[], openId: string | undefined): void;
  /** Puts the keyboard in the search box, its words selected. */
  focusSearch(): void;
  /** The list went off screen: a search on its way is for nobody now. */
  leave(): void;
  /** Searches again for words whose answer `leave` dropped. */
  resume(): void;
}

/**
 * The side list of saved conversations, most recently active first, with
 * a box above it that finds conversations by words in their titles and
 * messages. A conversation found opens at the message that matched.
 */
export function createListPane({
  area,
  api,
  visible,
  select,
}: {
  /** Where a pressed button holds back redraws: the whole view. */
  area: HTMLElement;
  api: Pick<AriadneBridge, 'call'>;
  /** Whether the list is on screen. */
  visible(): boolean;
  /** Opens conversation `id`, at message `messageId` when given. */
  select(id: string, messageId?: number): void;
}): ListPane {
  const search = createListSearch({ api, open: visible, found: () => draw() });
  const { box, status, found, list, empty, element } = listDom();
  let last: { list: Conversation[]; openId: string | undefined } = {
    list: [],
    openId: undefined,
  };
  /** What the list held when it was last searched, to search again on a change. */
  let searched = '';
  const guard = holdWhilePressed(area, () => draw());
  // A long history draws only the rows in view.
  const rows = createVirtualList<Conversation>({
    container: list,
    key: (conversation) => conversation.id,
    render: (conversation, index) => {
      return markPosition(
        item(conversation, last.openId, select),
        index,
        last.list.length,
      );
    },
    spacer: () => el('li'),
    // A row of title and time, in conversations.css.
    rowHeight: 59,
  });

  const choose = (at: FoundAt) => select(at.id, at.messageId);

  function draw(): void {
    if (guard.held()) return;
    const { state } = search;
    const searching = state.kind !== 'off';
    list.hidden = searching;
    found.hidden = !searching;
    status.textContent = foundText(state);
    if (searching) {
      empty.hidden = true;
      keepingFocus(found, () =>
        found.replaceChildren(
          ...foundRows(state, {
            openId: last.openId,
            choose,
            retry: () => void search.searchNow().catch(() => {}),
          }),
        ),
      );
      return;
    }
    found.replaceChildren();
    // Keep the keyboard on the same conversation across a redraw.
    const focused = (document.activeElement as HTMLElement | null)?.dataset[
      'conversationId'
    ];
    rows.setItems(last.list);
    empty.hidden = last.list.length > 0;
    if (focused)
      list
        .querySelector<HTMLElement>(`[data-conversation-id="${focused}"]`)
        ?.focus();
  }

  listenToBox(box, {
    type: (words) => search.type(words),
    // Enter opens the first conversation found for the words as typed.
    openFirst: () => {
      search.type(box.value);
      void search
        .searchNow()
        .then(([first]) => {
          if (first)
            choose({ id: first.id, messageId: first.messageId ?? undefined });
        })
        // The failure shows in the list, with Try again.
        .catch(() => {});
    },
    rows: () => (search.state.kind === 'off' ? list : found),
  });
  moveBetweenRows(element, box);

  return {
    element,
    render(conversations, openId) {
      last = { list: conversations, openId };
      if (search.state.kind !== 'off') {
        // A new message or a rename can change what the words find.
        const now = conversations
          .map((c) => `${c.id}${c.updatedAt}${c.title}`)
          .join();
        if (searched && now !== searched) search.refresh();
        searched = now;
      } else searched = '';
      draw();
    },
    focusSearch() {
      box.focus();
      box.select();
    },
    leave() {
      search.cancel();
      // The answer it dropped is asked again when the list shows next.
      if (search.state.kind !== 'off') searched = 'left';
    },
    resume() {
      if (search.state.kind !== 'off') search.refresh();
    },
  };
}

/** A saved conversation's row: its title, and when it was active or that it is answering. */
function item(
  conversation: Conversation,
  openId: string | undefined,
  select: (id: string) => void,
): HTMLLIElement {
  const button = el(
    'button',
    { type: 'button', className: 'chat-item' },
    el('span', {
      className: 'chat-item-title',
      textContent: conversation.title,
    }),
    el('span', {
      className: 'chat-item-meta',
      textContent:
        conversation.status === 'answering'
          ? 'Answering…'
          : runTime(conversation.updatedAt),
    }),
  );
  button.dataset['conversationId'] = conversation.id;
  button.setAttribute('aria-current', String(conversation.id === openId));
  button.addEventListener('click', () => select(conversation.id));
  return el('li', {}, button);
}

/** Up and Down move between the rows shown; Up from the first goes back to the box. */
function moveBetweenRows(element: HTMLElement, box: HTMLInputElement): void {
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const target = event.target as HTMLElement;
    if (!target.matches('button.chat-item')) return;
    const buttons = [
      ...element.querySelectorAll<HTMLElement>(
        'ul:not([hidden]) button.chat-item',
      ),
    ];
    const at = buttons.indexOf(target);
    const next = event.key === 'ArrowDown' ? buttons[at + 1] : buttons[at - 1];
    event.preventDefault();
    (next ?? (event.key === 'ArrowUp' ? box : target)).focus();
  });
}

/** The box that finds conversations by words. */
function searchBox(): HTMLInputElement {
  const box = el('input', {
    type: 'search',
    className: 'field small chat-find',
    placeholder: 'Search conversations',
  });
  box.setAttribute(
    'aria-label',
    'Search conversations by words in their titles and messages',
  );
  box.title = `Search conversations (${isMac() ? '⌘F' : 'Ctrl+F'})`;
  return box;
}

/** Typing searches; Escape empties the box, Down goes to the rows, Enter opens the first. */
function listenToBox(
  box: HTMLInputElement,
  on: { type(words: string): void; openFirst(): void; rows(): HTMLElement },
): void {
  box.addEventListener('input', () => on.type(box.value));
  box.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && box.value) {
      // An empty box lets Escape through, to close the side panel.
      event.preventDefault();
      event.stopPropagation();
      box.value = '';
      on.type('');
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      on.rows().querySelector<HTMLElement>('button.chat-item')?.focus();
    } else if (event.key === 'Enter' && box.value.trim()) {
      event.preventDefault();
      on.openFirst();
    }
  });
}

/** The search box, what it found, the list and its empty note. */
function listDom() {
  const box = searchBox();
  const status = el('p', { className: 'chat-list-status' });
  status.setAttribute('role', 'status');
  const found = el('ul', { className: 'chat-list chat-found' });
  found.setAttribute('aria-label', 'Conversations found');
  const list = el('ul', { className: 'chat-list' });
  const empty = el('p', {
    className: 'chat-list-empty',
    textContent: 'Conversations you start are kept here.',
  });
  const element = el(
    'nav',
    { className: 'chat-side' },
    el('div', { className: 'chat-find-bar' }, box),
    status,
    found,
    list,
    empty,
  );
  element.setAttribute('aria-label', 'Conversations');
  return { box, status, found, list, empty, element };
}
