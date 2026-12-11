import type { ConversationMessage, ConversationRef } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import type {
  LiveReply,
  OpenConversation,
} from '../state/conversation-state.ts';
import { memorySuggestions, type MemoryAnswers } from './memory-suggestions.ts';
import { replyChanges, type ReplyChangesOptions } from './reply-changes.ts';
import { itemLink, richText, type OpenLink } from './rich-text.ts';
import { sentAttachments } from './sent-attachments.ts';

export interface Transcript {
  readonly element: HTMLElement;
  /** Draws the open conversation's messages and the reply on its way. */
  render(open: OpenConversation | undefined, answering: boolean): void;
  /** Draws only the reply on its way, as text streams in. */
  renderLive(open: OpenConversation): void;
}

const INTRO =
  'Ask about anything in your workspace. Beside a page (Ctrl+J), the open page goes along with your question. Attach pictures, PDFs and text files with Attach (Ctrl+U), or drop or paste them into the question box; type @ to attach a page, task or conversation. The assistant searches and reads your pages and tasks, answers with links to what it read, and can create and change pages and tasks, or make a small interactive tool such as a calculator, when you ask. Every change is listed under its reply, where you can undo it. When you tell it something worth remembering, it suggests saving it to your Memory page, which every conversation keeps in mind. Under Model, pick who answers: Claude on your Claude Code sign-in, which counts against your Claude subscription, a ChatGPT model on your Codex sign-in, which counts against your ChatGPT plan, Gemini CLI on your Google sign-in, Copilot CLI on your GitHub Copilot sign-in, or a local model from Settings under AI.';

/** A line of links to the items a message is about or read. */
function refs(
  label: string,
  items: ConversationRef[],
  open: OpenLink,
): HTMLElement[] {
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

/** The messages of the open conversation, as a log. */
export function createTranscript(
  options: ReplyChangesOptions &
    MemoryAnswers & {
      /** Opens an attached file with the computer's own app. */
      openFile(file: { id: string; name: string }): void;
    },
): Transcript {
  const { open } = options;
  const list = el('ol', { className: 'chat-messages' });
  const element = el('div', { className: 'chat-transcript' }, list);
  element.setAttribute('role', 'log');
  element.setAttribute('aria-label', 'Messages');
  let liveItem: HTMLLIElement | undefined;
  /** Set while a redraw of the reply on its way waits for the next frame. */
  let liveFrame: number | undefined;

  function messageItem(message: ConversationMessage): HTMLLIElement {
    if (message.role === 'user')
      return el(
        'li',
        { className: 'chat-message chat-question' },
        el('div', { className: 'chat-text', textContent: message.text }),
        ...sentAttachments(message.attachments, options),
        // The page it was asked beside, titled as it was then.
        ...refs('About', message.reads, open),
      );
    return el(
      'li',
      { className: 'chat-message chat-answer' },
      ...(message.text ? [richText(message.text, open)] : []),
      ...refs('Read', message.reads, open),
      ...replyChanges(message.changes, options),
      ...memorySuggestions(message, options),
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

  /** What was last asked to be drawn, for a redraw held while pressing. */
  let last: { open: OpenConversation | undefined; answering: boolean } = {
    open: undefined,
    answering: false,
  };
  const guard = holdWhilePressed(element, () =>
    render(last.open, last.answering),
  );

  /** The row whose link or button has focus, and which of the two. */
  function focusedChange(): { id: string; button: boolean } | undefined {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !list.contains(active)) return;
    const id = active.dataset['change'];
    return id === undefined
      ? undefined
      : { id, button: active.tagName === 'BUTTON' };
  }

  /** Focus back on that change's button, or its link once it is undone. */
  function refocus({ id, button }: { id: string; button: boolean }): void {
    const matches = [
      ...list.querySelectorAll<HTMLElement>('[data-change]'),
    ].filter((node) => node.dataset['change'] === id);
    const target =
      matches.find((node) => (node.tagName === 'BUTTON') === button) ??
      matches[0];
    target?.focus();
  }

  /** Whether the user is reading the end, so new text should follow. */
  const atEnd = () =>
    element.scrollHeight - element.scrollTop - element.clientHeight < 48;

  function render(
    conversation: OpenConversation | undefined,
    answering: boolean,
  ): void {
    last = { open: conversation, answering };
    // A redraw would take away the Undo button being pressed.
    if (guard.held()) return;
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
    const focused = focusedChange();
    list.replaceChildren(...items);
    if (focused) refocus(focused);
    if (follow) element.scrollTop = element.scrollHeight;
  }

  function renderLive(conversation: OpenConversation): void {
    // Text comes in many small pieces: draw at most once a frame.
    if (!liveItem || liveFrame !== undefined) return;
    liveFrame = requestAnimationFrame(() => {
      liveFrame = undefined;
      if (!liveItem) return;
      const follow = atEnd();
      liveItem.replaceChildren(...liveContent(conversation.live));
      if (follow) element.scrollTop = element.scrollHeight;
    });
  }

  return { element, render, renderLive };
}
