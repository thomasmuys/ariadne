import {
  answerGroups,
  shownAnswer,
  type AnswerGroup,
  type ConversationMessage,
  type ConversationRef,
} from '@ariadne/contracts';
import { button, el, keepingFocus } from '../../dom.ts';
import { holdWhilePressed } from '../../press-guard.ts';
import { didAction } from '../../tips/actions.ts';
import type {
  LiveReply,
  OpenConversation,
} from '../state/conversation-state.ts';
import { memorySuggestions, type MemoryAnswers } from './memory-suggestions.ts';
import {
  keepingChangeFocus,
  replyChanges,
  type ReplyChangesOptions,
} from './reply-changes.ts';
import { itemLink, richText, type OpenLink } from './rich-text.ts';
import {
  answerBar,
  createRetryControls,
  type AnswerActions,
} from './answer-bar.ts';
import { sentAttachments } from './sent-attachments.ts';

/** What the transcript shows besides the messages. */
export interface TranscriptState {
  /** The conversation is answering: the reply on its way shows last. */
  answering: boolean;
  /** The question being edited in the box, which sending replaces. */
  editing: number | undefined;
}

export interface Transcript {
  readonly element: HTMLElement;
  /** Draws the open conversation's messages and the reply on its way. */
  render(open: OpenConversation | undefined, state: TranscriptState): void;
  /** Draws only the reply on its way, as text streams in. */
  renderLive(open: OpenConversation): void;
}

const INTRO =
  'Ask about anything in your workspace. Edit your last question, or Retry an answer with the same or another model. Beside a page (Ctrl+J), the open page goes along with your question. Attach pictures, PDFs and text files with Attach (Ctrl+U), or drop or paste them into the question box; type @ to attach a page, task or conversation. The assistant searches and reads your pages and tasks, answers with links to what it read, and can create and change pages and tasks, or make a small interactive tool such as a calculator, when you ask. Every change is listed under its reply, where you can undo it. When you tell it something worth remembering, it suggests saving it to your Memory page, which every conversation keeps in mind. Under Model, pick who answers: Claude on your Claude Code sign-in, which counts against your Claude subscription, a ChatGPT model on your Codex sign-in, which counts against your ChatGPT plan, Gemini CLI on your Google sign-in, Copilot CLI on your GitHub Copilot sign-in, or a local model from Settings under AI.';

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

type TranscriptOptions = ReplyChangesOptions &
  MemoryAnswers &
  AnswerActions & {
    /** Opens an attached file with the computer's own app. */
    openFile(file: { id: string; name: string }): void;
    /** Puts the last question back in the box to change it. */
    edit(question: ConversationMessage): void;
  };

/** A question, with Edit when it is the last one and nothing answers. */
function questionItem(
  message: ConversationMessage,
  editable: boolean,
  options: TranscriptOptions,
): HTMLLIElement {
  const { open } = options;
  return el(
    'li',
    { className: 'chat-message chat-question' },
    el('div', { className: 'chat-text', textContent: message.text }),
    ...sentAttachments(message.attachments, options),
    // The page it was asked beside, titled as it was then.
    ...refs('About', message.reads, open),
    ...(editable ? [editButton(message, options)] : []),
  );
}

function editButton(
  message: ConversationMessage,
  options: TranscriptOptions,
): HTMLElement {
  const pressed = () => {
    didAction('question-edit-button-used');
    options.edit(message);
  };
  const edit = button('Edit', pressed, {
    className: 'quiet small',
    title: 'Edit your question (↑ in an empty question box)',
  });
  edit.dataset['focusKey'] = 'edit';
  return el('div', { className: 'chat-question-bar' }, edit);
}

/** An answer: its text, what it read and changed, and what it suggested. */
function answerItem(
  message: ConversationMessage,
  options: TranscriptOptions,
): HTMLLIElement {
  const { open } = options;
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

/** The messages of the open conversation, as a log. */
export function createTranscript(options: TranscriptOptions): Transcript {
  const { open } = options;
  const list = el('ol', { className: 'chat-messages' });
  const element = el('div', { className: 'chat-transcript' }, list);
  element.setAttribute('role', 'log');
  element.setAttribute('aria-label', 'Messages');
  let liveItem: HTMLLIElement | undefined;
  /** Set while a redraw of the reply on its way waits for the next frame. */
  let liveFrame: number | undefined;

  /**
   * A question and the answer shown for it, with Edit and Retry on the
   * last one while nothing is answering. While its question is asked
   * again, the last question shows no answer: the new one is on its way.
   */
  function groupItems(
    { question, answers }: AnswerGroup,
    last: boolean,
    { answering, editing }: TranscriptState,
  ): HTMLLIElement[] {
    const idle = last && !answering && editing === undefined;
    const answer =
      last && answering
        ? answers.findLast((a) => !a.hidden)
        : shownAnswer(answers);
    const items = [
      ...(question ? [questionItem(question, idle, options)] : []),
      ...(answer ? [answerItem(answer, options)] : []),
    ];
    if (answer)
      items
        .at(-1)
        ?.append(
          ...answerBar(answers, answer, options, idle ? retry : undefined),
        );
    if (question && question.id === editing)
      for (const item of items) item.classList.add('chat-replacing');
    return items;
  }

  function liveContent(live: LiveReply | undefined): (Node | string)[] {
    const step = live?.step ?? 'Thinking…';
    return [
      el('p', { className: 'chat-step', textContent: step }),
      ...(live?.text ? [richText(live.text, open)] : []),
    ];
  }

  /** What was last asked to be drawn, for a redraw held while pressing. */
  let last: { open: OpenConversation | undefined; state: TranscriptState } = {
    open: undefined,
    state: { answering: false, editing: undefined },
  };
  const redrawLast = () => render(last.open, last.state);
  const guard = holdWhilePressed(element, redrawLast);
  // Its menu would close under the user: redraws wait until it does.
  const retry = createRetryControls(options, redrawLast);

  /** Whether the user is reading the end, so new text should follow. */
  const atEnd = () =>
    element.scrollHeight - element.scrollTop - element.clientHeight < 48;

  function render(
    conversation: OpenConversation | undefined,
    state: TranscriptState,
  ): void {
    last = { open: conversation, state };
    // A redraw would take away the Undo button being pressed.
    if (guard.held() || retry.isOpen) return;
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
    const groups = answerGroups(conversation.messages());
    const items = groups.flatMap((group, index) =>
      groupItems(group, index === groups.length - 1, state),
    );
    if (state.answering) {
      liveItem = el(
        'li',
        { className: 'chat-message chat-answer chat-live' },
        ...liveContent(conversation.live),
      );
      items.push(liveItem);
    }
    keepingChangeFocus(list, () =>
      keepingFocus(list, () => list.replaceChildren(...items)),
    );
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
