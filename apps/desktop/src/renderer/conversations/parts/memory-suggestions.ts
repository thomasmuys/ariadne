import type { ConversationMessage } from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { el } from '../../dom.ts';
import type { OpenConversation } from '../state/conversation-state.ts';

export interface MemoryAnswers {
  /** Saves a suggested fact to the Memory page, or dismisses it. */
  answerMemory(messageId: number, index: number, save: boolean): void;
  /**
   * Suggestions whose answer is on its way, by `messageId:index`: true
   * while saving, false while dismissing.
   */
  readonly answeringMemory: ReadonlyMap<string, boolean>;
  /** Opens the Memory page. */
  openMemory(): void;
}

const key = (messageId: number, index: number) => `${messageId}:${index}`;

/**
 * Facts a reply suggested remembering, one row each: the fact, then Save to
 * memory and Dismiss, or what the user chose. Each control carries
 * `data-change`, ending in the answer it gives or shows, so a redraw puts
 * focus back where it was: on Open Memory after Save, on "Not saved" after
 * Dismiss.
 */
export function memorySuggestions(
  message: ConversationMessage,
  { answerMemory, answeringMemory, openMemory }: MemoryAnswers,
): HTMLElement[] {
  if (message.memory.length === 0) return [];
  const rows = message.memory.map((suggestion, index) => {
    const id = `memory:${key(message.id, index)}`;
    const pending = answeringMemory.get(key(message.id, index));
    const busy = pending !== undefined;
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
            rowButton('Open Memory', `${id}:save`, openMemory),
          ]
        : suggestion.status === 'dismissed'
          ? [notSaved(`${id}:dismiss`)]
          : [
              rowButton(
                pending === true ? 'Saving…' : 'Save to memory',
                `${id}:save`,
                () => answerMemory(message.id, index, true),
                { busy, about: suggestion.text },
              ),
              rowButton(
                pending === false ? 'Dismissing…' : 'Dismiss',
                `${id}:dismiss`,
                () => answerMemory(message.id, index, false),
                { busy, about: suggestion.text },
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

/**
 * What a dismissed row says. It takes focus from the Dismiss button that
 * made it, so a redraw does not drop focus to the page.
 */
function notSaved(change: string): HTMLElement {
  const state = el('span', {
    className: 'chat-change-state',
    textContent: 'Not saved',
  });
  state.tabIndex = -1;
  state.dataset['change'] = change;
  return state;
}

function rowButton(
  text: string,
  change: string,
  press: () => void,
  { busy = false, about }: { busy?: boolean; about?: string } = {},
): HTMLButtonElement {
  const button = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: text,
  });
  // Not `disabled`, which would drop focus while the answer is on its way.
  if (busy) button.setAttribute('aria-disabled', 'true');
  // Starts with the visible words, so voice control finds it.
  if (about) button.setAttribute('aria-label', `${text}, ${about}`);
  button.dataset['change'] = change;
  button.addEventListener('click', () => {
    if (!busy) press();
  });
  return button;
}

/** Saving and dismissing what replies suggested remembering, under replies. */
export function createMemoryAnswers({
  api,
  onError,
  open,
  openPage,
  visible,
  redraw,
}: {
  api: Pick<AriadneBridge, 'call'>;
  onError(error: unknown): void;
  /** The open conversation. */
  open: () => OpenConversation;
  openPage(id: string): void;
  /** Whether the conversation is on screen: Memory opens only from there. */
  visible(): boolean;
  redraw(): void;
}): MemoryAnswers {
  const answeringMemory = new Map<string, boolean>();
  let opening = false;
  return {
    answeringMemory,
    answerMemory(messageId, index, save) {
      const busy = key(messageId, index);
      if (answeringMemory.has(busy)) return;
      answeringMemory.set(busy, save);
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
      if (opening) return;
      opening = true;
      api
        .call('memory.open')
        .then((page) => {
          // Left the conversation meanwhile: the user has moved on.
          if (visible()) openPage(page.id);
        })
        .catch(onError)
        .finally(() => (opening = false));
    },
  };
}
