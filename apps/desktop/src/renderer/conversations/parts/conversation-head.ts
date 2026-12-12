import type { Conversation } from '@ariadne/contracts';
import { el } from '../../dom.ts';
import type { UsageLine } from '../../usage/usage-line.ts';
import type { MoveToProject } from './move-to-project.ts';

export interface ConversationHead {
  readonly element: HTMLElement;
  /** Shows the open conversation, or the start of a new one. */
  render(conversation: Conversation | undefined): void;
}

/** How long Delete waits for its confirming second press. */
const ARMED_MS = 4_000;

/** A toggle that stars the conversation it is pointed at. */
export interface ConversationStar {
  readonly element: HTMLElement;
  /** Points the toggle at a conversation, or hides it for none. */
  show(id: string | undefined): void;
}

/**
 * The open conversation's title, the tokens its answers took, its star,
 * Move to project, Rename and Delete.
 */
export function createConversationHead({
  rename,
  remove,
  star,
  usage,
  move,
}: {
  rename(id: string, title: string): void;
  remove(id: string): void;
  star?: ConversationStar | undefined;
  usage?: UsageLine | undefined;
  move?: MoveToProject | undefined;
}): ConversationHead {
  const title = el('h2', { className: 'chat-title' });
  const field = el('input', { className: 'chat-title-field', hidden: true });
  field.setAttribute('aria-label', 'Conversation title');
  const renameButton = el('button', {
    type: 'button',
    className: 'quiet small',
    textContent: 'Rename',
  });
  const deleteButton = el('button', {
    type: 'button',
    className: 'quiet small danger',
    textContent: 'Delete',
  });
  const element = el(
    'div',
    { className: 'chat-pane-head' },
    title,
    field,
    ...(usage ? [usage.element] : []),
    ...(star ? [star.element] : []),
    ...(move?.elements ?? []),
    renameButton,
    deleteButton,
  );
  let shown: Conversation | undefined;
  let armedTimer: ReturnType<typeof setTimeout> | undefined;

  const disarm = () => {
    clearTimeout(armedTimer);
    armedTimer = undefined;
    deleteButton.textContent = 'Delete';
  };

  /** Ends renaming, saving what was typed unless `save` is false. */
  function finishRename(save: boolean): void {
    if (field.hidden) return;
    const value = field.value.trim();
    field.hidden = true;
    title.hidden = false;
    renameButton.hidden = false;
    if (save && shown && value && value !== shown.title)
      rename(shown.id, value);
  }

  renameButton.addEventListener('click', () => {
    if (!shown) return;
    field.value = shown.title;
    field.hidden = false;
    title.hidden = true;
    renameButton.hidden = true;
    field.focus();
    field.select();
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      finishRename(true);
      renameButton.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishRename(false);
      renameButton.focus();
    }
  });
  field.addEventListener('blur', () => finishRename(true));
  deleteButton.addEventListener('click', () => {
    if (!shown) return;
    if (armedTimer === undefined) {
      deleteButton.textContent = 'Delete for good?';
      armedTimer = setTimeout(disarm, ARMED_MS);
      return;
    }
    disarm();
    remove(shown.id);
  });
  deleteButton.addEventListener('blur', disarm);

  return {
    element,
    render(conversation) {
      // Another conversation: what was being typed belongs to the last one.
      if (conversation?.id !== shown?.id) {
        // Saved for one that still exists; one deleted elsewhere is gone.
        finishRename(conversation !== undefined);
        disarm();
      }
      shown = conversation;
      title.textContent = conversation?.title ?? 'New conversation';
      star?.show(conversation?.id);
      move?.show(conversation);
      usage?.show(conversation?.id);
      renameButton.hidden = !conversation || !field.hidden;
      deleteButton.hidden = !conversation;
    },
  };
}
