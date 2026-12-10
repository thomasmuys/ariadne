import type { ConversationMessage } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import type { OpenConversation } from '../state/conversation-state.ts';

export interface MemoryAnswers {
  /** Saves a suggested fact to the Memory page, or dismisses it. */
  answerMemory(messageId: number, index: number, save: boolean): void;
  /** Suggestions whose answer is on its way, as `messageId:index`. */
  readonly answeringMemory: ReadonlySet<string>;
  /** Opens the Memory page. */
  openMemory(): void;
}

const key = (messageId: number, index: number) => `${messageId}:${index}`;

/**
 * Facts a reply suggested remembering, one row each: the fact, then Save to
 * memory and Dismiss, or what the user chose. The buttons carry
 * `data-change` so a redraw puts focus back on the same row.
 */
export function memorySuggestions(
  message: ConversationMessage,
  { answerMemory, answeringMemory, openMemory }: MemoryAnswers,
): HTMLElement[] {
  if (message.memory.length === 0) return [];
  const rows = message.memory.map((suggestion, index) => {
    const id = `memory:${key(message.id, index)}`;
    const busy = answeringMemory.has(key(message.id, index));
    const fact = el('span', {
      className: 'chat-change-what',
      textContent: suggestion.text,
    });
    const actions: HTMLElement[] =
      suggestion.status === 'saved'
        ? [
            el('span', {
              className: 'chat-change-state',
              textContent: 'Saved',
            }),
            rowButton('Open Memory', id, openMemory),
          ]
        : suggestion.status === 'dismissed'
          ? [
              el('span', {
                className: 'chat-change-state',
                textContent: 'Not saved',
              }),
            ]
          : [
              rowButton(
                busy ? 'Saving…' : 'Save to memory',
                id,
                () => answerMemory(message.id, index, true),
                { busy, label: `Save to memory, ${suggestion.text}` },
              ),
              rowButton(
                'Dismiss',
                id,
                () => answerMemory(message.id, index, false),
                { busy, label: `Dismiss, ${suggestion.text}` },
              ),
            ];
    return el(
      'li',
      {
        className:
          suggestion.status === 'dismissed'
            ? 'chat-change undone'
            : 'chat-change',
      },
      fact,
      el('span', { className: 'chat-change-actions' }, ...actions),
    );
  });
  const list = el('ul', { className: 'chat-changes' }, ...rows);
  list.setAttribute('aria-label', 'Suggested for your memory');
  return [
    el(
      'div',
      { className: 'chat-refs' },
      el('span', { className: 'chat-refs-label', textContent: 'Remember?' }),
      list,
    ),
  ];
}

function rowButton(
  text: string,
  change: string,
  press: () => void,
  { busy = false, label }: { busy?: boolean; label?: string } = {},
): HTMLButtonElement {
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: text,
  });
  // Not `disabled`, which would drop focus while the answer is on its way.
  if (busy) button.setAttribute('aria-disabled', 'true');
  // Starts with the visible words, so voice control finds it.
  if (label) button.setAttribute('aria-label', label);
  button.dataset['change'] = change;
  button.addEventListener('click', () => {
    if (!busy) press();
  });
  return button;
}

/** Saving and dismissing what replies suggested remembering, in the Chat view. */
export function createMemoryAnswers({
  api,
  onError,
  open,
  openPage,
  redraw,
}: {
  api: Pick<AriadneBridge, 'call'>;
  onError(error: unknown): void;
  /** The open conversation. */
  open: () => OpenConversation;
  openPage(id: string): void;
  redraw(): void;
}): MemoryAnswers {
  const answeringMemory = new Set<string>();
  return {
    answeringMemory,
    answerMemory(messageId, index, save) {
      const busy = key(messageId, index);
      if (answeringMemory.has(busy)) return;
      answeringMemory.add(busy);
      const target = open();
      redraw();
      api
        .call('conversations.answerMemory', { messageId, index, save })
        .then(({ conversationId, message }) => {
          // The host's event may come first or after: either fills it in.
          if (conversationId === target.id) target.add(message);
        })
        .catch(onError)
        .finally(() => {
          answeringMemory.delete(busy);
          redraw();
        });
    },
    openMemory() {
      api
        .call('memory.open')
        .then((page) => openPage(page.id))
        .catch(onError);
    },
  };
}
