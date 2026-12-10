import type { ReplyChange } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { createViewHead } from '../../view-head.ts';
import { createComposer, type Composer } from './composer.ts';
import {
  createConversationHead,
  type ConversationHead,
  type ConversationStar,
} from './conversation-head.ts';
import { createListPane, type ListPane } from './list-pane.ts';
import type { MemoryAnswers } from './memory-suggestions.ts';
import type { OpenLink } from './rich-text.ts';
import { createTranscript, type Transcript } from './transcript.ts';

export interface ChatLayout {
  heading: HTMLElement;
  listPane: ListPane;
  head: ConversationHead;
  transcript: Transcript;
  composer: Composer;
}

/** What the user can do in the Chat view, for its parts to call. */
export interface ChatActions extends MemoryAnswers {
  open: OpenLink;
  select(id: string): void;
  startNew(): void;
  send(text: string, model: string | undefined): Promise<boolean>;
  stop(): void;
  rename(id: string, title: string): void;
  remove(id: string): void;
  /** Takes back a change a reply made. */
  undo(change: ReplyChange): void;
  /** Changes whose undo is on its way. */
  undoing: ReadonlySet<number>;
  /** Stars the open conversation into Favourites. */
  star?: ConversationStar | undefined;
  /** Lists every artifact replies made. */
  openArtifacts(): void;
}

/**
 * Builds the Chat view in `root`: a header with New conversation, the list
 * of conversations beside the open one, and the box to ask in.
 */
export function createChatLayout(
  root: HTMLElement,
  actions: ChatActions,
): ChatLayout {
  const newButton = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'New conversation',
  });
  const memoryButton = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Memory',
  });
  memoryButton.addEventListener('click', () => actions.openMemory());
  const artifactsButton = button('Artifacts', () => actions.openArtifacts(), {
    className: 'quiet small',
  });
  const viewHead = createViewHead(memoryButton, artifactsButton, newButton);
  const heading = viewHead.title;
  heading.textContent = 'Chat';
  const head = createConversationHead(actions);
  const transcript = createTranscript(actions);
  const composer = createComposer(actions);
  const pane = el(
    'section',
    { className: 'chat-pane' },
    head.element,
    transcript.element,
    composer.element,
  );
  pane.setAttribute('aria-label', 'Conversation');
  const listPane = createListPane({ area: root, select: actions.select });
  root.replaceChildren(
    viewHead.element,
    el('div', { className: 'chat-columns' }, listPane.element, pane),
  );
  newButton.addEventListener('click', () => {
    actions.startNew();
    composer.input.focus();
  });
  return { heading, listPane, head, transcript, composer };
}
