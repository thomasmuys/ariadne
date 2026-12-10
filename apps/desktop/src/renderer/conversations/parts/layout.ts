import { button, el } from '../../dom.ts';
import { createViewHead } from '../../view-head.ts';
import { createListPane, type ListPane } from './list-pane.ts';
import type { ConversationPane } from './pane.ts';

export interface ChatLayout {
  heading: HTMLElement;
  listPane: ListPane;
}

/**
 * Builds the Assistant view in `root`: a header with Memory, Artifacts and
 * New conversation, and the list of conversations beside the open one.
 */
export function createChatLayout(
  root: HTMLElement,
  {
    pane,
    openArtifacts,
    openMemory,
  }: {
    pane: Pick<
      ConversationPane,
      'element' | 'composer' | 'select' | 'startNew'
    >;
    /** Lists every artifact replies made. */
    openArtifacts(): void;
    openMemory(): void;
  },
): ChatLayout {
  const quiet = { className: 'quiet small' };
  const viewHead = createViewHead(
    button('Memory', openMemory, quiet),
    button('Artifacts', openArtifacts, quiet),
    button(
      'New conversation',
      () => {
        pane.startNew();
        pane.composer.input.focus();
      },
      quiet,
    ),
  );
  const heading = viewHead.title;
  heading.textContent = 'Assistant';
  const listPane = createListPane({ area: root, select: pane.select });
  root.replaceChildren(
    viewHead.element,
    el('div', { className: 'chat-columns' }, listPane.element, pane.element),
  );
  return { heading, listPane };
}
