import type { ConversationMessage, ConversationRef } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import type {
  LiveReply,
  OpenConversation,
} from '../state/conversation-state.ts';
import { itemLink, richText, type OpenLink } from './rich-text.ts';

export interface Transcript {
  readonly element: HTMLElement;
  /** Draws the open conversation's messages and the reply on its way. */
  render(open: OpenConversation | undefined, answering: boolean): void;
  /** Draws only the reply on its way, as text streams in. */
  renderLive(open: OpenConversation): void;
}

const INTRO =
  'Ask about anything in your workspace. Claude searches and reads your pages and tasks, answers with links to what it read, and can create pages and tasks when you ask. It uses your Claude Code sign-in, so replies count against your Claude subscription, not an API key.';

/** The messages of the open conversation, as a log. */
export function createTranscript(open: OpenLink): Transcript {
  const list = el('ol', { className: 'chat-messages' });
  const element = el('div', { className: 'chat-transcript' }, list);
  element.setAttribute('role', 'log');
  element.setAttribute('aria-label', 'Messages');
  let liveItem: HTMLLIElement | undefined;
  /** Set while a redraw of the reply on its way waits for the next frame. */
  let liveFrame: number | undefined;

  function refs(label: string, items: ConversationRef[]): HTMLElement[] {
    if (items.length === 0) return [];
    const links = items.flatMap((ref, index) => [
      ...(index > 0 ? [', '] : []),
      itemLink(ref.title, { kind: ref.kind, id: ref.id }, open),
    ]);
    return [
      el(
        'p',
        { className: 'chat-refs' },
        el('span', { className: 'chat-refs-label', textContent: label }),
        ' ',
        ...links,
      ),
    ];
  }

  function messageItem(message: ConversationMessage): HTMLLIElement {
    if (message.role === 'user')
      return el(
        'li',
        { className: 'chat-message chat-question' },
        el('div', { className: 'chat-text', textContent: message.text }),
      );
    return el(
      'li',
      { className: 'chat-message chat-answer' },
      ...(message.text ? [richText(message.text, open)] : []),
      ...refs('Read', message.reads),
      ...refs('Created', message.created),
      ...(message.error
        ? [el('p', { className: 'chat-error', textContent: message.error })]
        : []),
    );
  }

  function liveContent(live: LiveReply | undefined): (Node | string)[] {
    const step = live?.step ?? 'Thinking…';
    return [
      el('p', { className: 'chat-step', textContent: step }),
      ...(live?.text ? [richText(live.text, open)] : []),
    ];
  }

  /** Whether the user is reading the end, so new text should follow. */
  const atEnd = () =>
    element.scrollHeight - element.scrollTop - element.clientHeight < 48;

  return {
    element,
    render(conversation, answering) {
      if (liveFrame !== undefined) cancelAnimationFrame(liveFrame);
      liveFrame = undefined;
      const follow = atEnd();
      liveItem = undefined;
      if (!conversation || conversation.messages().length === 0) {
        list.replaceChildren(
          el('li', { className: 'chat-intro', textContent: INTRO }),
        );
        return;
      }
      const items = conversation.messages().map(messageItem);
      if (answering) {
        liveItem = el(
          'li',
          { className: 'chat-message chat-answer chat-live' },
          ...liveContent(conversation.live),
        );
        items.push(liveItem);
      }
      list.replaceChildren(...items);
      if (follow) element.scrollTop = element.scrollHeight;
    },
    renderLive(conversation) {
      // Text comes in many small pieces: draw at most once a frame.
      if (!liveItem || liveFrame !== undefined) return;
      liveFrame = requestAnimationFrame(() => {
        liveFrame = undefined;
        if (!liveItem) return;
        const follow = atEnd();
        liveItem.replaceChildren(...liveContent(conversation.live));
        if (follow) element.scrollTop = element.scrollHeight;
      });
    },
  };
}
