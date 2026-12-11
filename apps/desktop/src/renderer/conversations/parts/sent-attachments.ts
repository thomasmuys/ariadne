import { fileUrl, type ConversationAttachment } from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { itemLink, type OpenLink } from './rich-text.ts';

/** What a question's attachment is, in words. */
const KIND_WORDS = {
  picture: 'Picture',
  pdf: 'PDF',
  text: 'Text',
  page: 'Page',
  task: 'Task',
  conversation: 'Chat',
} as const;

/** Why an attachment did not reach the model, for its chip. */
function leftOutNote(attachment: ConversationAttachment): string | undefined {
  if (attachment.kind !== 'file' || !attachment.leftOut) return undefined;
  return attachment.type === 'picture'
    ? "Left out: the model can't see pictures"
    : 'Left out: it could not be read';
}

/**
 * What a question carried, under its text: a picture as a small preview
 * and a file as its name, each opening in the computer's own app, and a
 * page, task or conversation as a link to it.
 */
export function sentAttachments(
  attachments: readonly ConversationAttachment[],
  {
    open,
    openFile,
  }: {
    open: OpenLink;
    openFile(file: { id: string; name: string }): void;
  },
): HTMLElement[] {
  if (attachments.length === 0) return [];
  const items = attachments.map((attachment) => {
    const word =
      KIND_WORDS[
        attachment.kind === 'file' ? attachment.type : attachment.kind
      ];
    const note = leftOutNote(attachment);
    const target =
      attachment.kind === 'file'
        ? fileButton(attachment, () => openFile(attachment))
        : itemLink(
            attachment.title || 'Untitled',
            { kind: attachment.kind, id: attachment.id },
            open,
          );
    const item = el(
      'li',
      { className: 'chat-attachment' },
      el('span', { className: 'chat-attachment-kind', textContent: word }),
      target,
      ...(note
        ? [el('span', { className: 'chat-attachment-note', textContent: note })]
        : []),
    );
    if (note) item.dataset['state'] = 'note';
    return item;
  });
  const list = el('ul', { className: 'chat-attachments' }, ...items);
  list.setAttribute('aria-label', 'Attached');
  return [list];
}

/** A file's name as a button that opens it; a picture shows a preview. */
function fileButton(
  file: Extract<ConversationAttachment, { kind: 'file' }>,
  openIt: () => void,
): HTMLButtonElement {
  const opener = button(file.name, openIt, {
    className: 'quiet small chat-attachment-name',
    title: `Open ${file.name}`,
  });
  if (file.type === 'picture')
    opener.prepend(
      el('img', {
        className: 'chat-attachment-thumb',
        src: fileUrl(file.id),
        alt: '',
        loading: 'lazy',
      }),
    );
  return opener;
}
