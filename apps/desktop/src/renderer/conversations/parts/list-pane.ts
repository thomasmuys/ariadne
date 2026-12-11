import type { Conversation } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { runTime } from '../../runs/run-time.ts';
import { createVirtualList } from '../../virtual-list/virtual-list.ts';

export interface ListPane {
  readonly element: HTMLElement;
  render(list: Conversation[], openId: string | undefined): void;
}

/** The side list of saved conversations, most recently active first. */
export function createListPane({
  area,
  select,
}: {
  /** Where a pressed button holds back redraws: the whole view. */
  area: HTMLElement;
  select(id: string): void;
}): ListPane {
  const list = el('ul', { className: 'chat-list' });
  const empty = el('p', {
    className: 'chat-list-empty',
    textContent: 'Conversations you start are kept here.',
  });
  const element = el('nav', { className: 'chat-side' }, list, empty);
  element.setAttribute('aria-label', 'Conversations');
  let last: { list: Conversation[]; openId: string | undefined } = {
    list: [],
    openId: undefined,
  };
  const guard = holdWhilePressed(area, () => draw());
  // A long history draws only the rows in view.
  const rows = createVirtualList<Conversation>({
    container: list,
    key: (conversation) => conversation.id,
    render: (conversation, index) => {
      const row = item(conversation, last.openId);
      row.setAttribute('aria-posinset', String(index + 1));
      row.setAttribute('aria-setsize', String(last.list.length));
      return row;
    },
    spacer: () => el('li'),
    // A row of title and time, in conversations.css.
    rowHeight: 58,
  });

  function item(conversation: Conversation, openId: string | undefined) {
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

  function draw(): void {
    if (guard.held()) return;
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

  return {
    element,
    render(conversations, openId) {
      last = { list: conversations, openId };
      draw();
    },
  };
}
