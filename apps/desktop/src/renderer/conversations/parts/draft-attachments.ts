import {
  MAX_UPLOAD_BYTES,
  attachedFileType,
  fileIdFromUrl,
  MAX_ATTACHMENTS,
  maxAttachmentBytes,
  sizeLabel,
  UNREADABLE_FILE_TEXT,
  type AttachedFileType,
  type AttachedItemKind,
  type AttachmentInput,
  type ConversationAttachment,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../../ipc.ts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { uploadFile } from '../../file-upload.ts';
import { iconButton } from '../../icons.ts';
import { shrinkPicture } from './picture-size.ts';

/** A file on its way to the host, stored, or refused. */
interface DraftFile {
  key: string;
  kind: 'file';
  name: string;
  /** Undefined for a kind of file Ariadne can't read. */
  type: AttachedFileType | undefined;
  /** Set once the host stored it. */
  id?: string | undefined;
  /** The shared file it is a copy of, while that is on its way. */
  shared?: string | undefined;
  /** Why it can't go along, in words for the user. */
  error?: string | undefined;
  /** A picture's thumbnail, while the chip shows. */
  preview?: string | undefined;
}

/** A file of the chat's project's shared folder, picked with `@`. */
interface SharedPick {
  projectId: string;
  path: string;
  name: string;
}

/** A page, task or conversation picked with `@`. */
interface DraftItem {
  key: string;
  kind: AttachedItemKind;
  id: string;
  title: string;
}

type Draft = DraftFile | DraftItem;

/** What an attached item is, in words for its chip. */
const ITEM_WORDS: Record<AttachedItemKind, string> = {
  page: 'Page',
  task: 'Task',
  conversation: 'Chat',
};

export interface DraftAttachments {
  /** The chips, and the line that says what just happened. */
  readonly element: HTMLElement;
  /**
   * Uploads files the user dropped, pasted or picked, and stores files of
   * the project's shared folder picked with `@`.
   */
  addFiles(files: readonly (File | SharedPick)[]): void;
  /** Adds a page, task or conversation picked with `@`. */
  addItem(item: { kind: AttachedItemKind; id: string; title: string }): void;
  /** What goes with the question; undefined while a file is still on its way. */
  inputs(): AttachmentInput[] | undefined;
  /** Whether a file is still on its way to the host. */
  busy(): boolean;
  /** Takes off the attachments that were sent, keeping any added since. */
  sent(inputs: readonly AttachmentInput[]): void;
  /** Removes the last chip, as Backspace in an empty box does. */
  removeLast(): boolean;
  /** Whether the model picked now sees pictures; chips say when not. */
  setSeesPictures(sees: boolean): void;
  /**
   * Shows what a question carried in place of the chips there are, to send
   * it again edited. Answers with what puts the chips there were back.
   */
  replaceWith(attachments: readonly ConversationAttachment[]): () => void;
}

/**
 * The attachments of the question being written: a chip each, removable
 * with its ×, with Undo for the last one removed. Files go to the host as
 * soon as they are added, so Send only waits for the ones still on their
 * way; files Ariadne can't read or that are too large say so on their chip
 * and never go along.
 */
export function createDraftAttachments({
  api,
  onChange,
  focusInput,
}: {
  api: Pick<AriadneBridge, 'call'>;
  /** After any change: Send may be ready or busy now. */
  onChange(): void;
  /** Where focus goes when the last chip is removed. */
  focusInput(): void;
}): DraftAttachments {
  let drafts: Draft[] = [];
  let removed: { draft: Draft; index: number } | undefined;
  let sees = true;
  let made = 0;
  const { list, status, element } = attachmentArea();

  const say = (text: string, undo?: () => void) => sayIn(status, text, undo);

  function changed(): void {
    draw();
    onChange();
  }

  function room(): boolean {
    if (drafts.length < MAX_ATTACHMENTS) return true;
    say(`A question can carry up to ${MAX_ATTACHMENTS} attachments.`);
    return false;
  }

  function addFiles(files: readonly (File | SharedPick)[]): void {
    for (const file of files) {
      if (picked(drafts, file)) continue;
      dropRefused(drafts, file);
      if (!room()) break;
      const { draft, storing } = startDraft(api, file, `a${++made}`);
      drafts.push(draft);
      void storing?.then(() => {
        if (drafts.includes(draft)) changed();
      });
    }
    changed();
  }

  function addItem(item: {
    kind: AttachedItemKind;
    id: string;
    title: string;
  }): void {
    if (drafts.some((d) => d.kind === item.kind && d.id === item.id)) return;
    if (!room()) return;
    drafts.push({ key: `a${++made}`, ...item });
    changed();
  }

  function remove(key: string): void {
    const index = drafts.findIndex((d) => d.key === key);
    const draft = drafts[index];
    if (!draft) return;
    const hadFocus = list.contains(document.activeElement);
    drafts = drafts.filter((d) => d !== draft);
    if (removed) forget(removed.draft);
    removed = { draft, index };
    say(`Removed ${nameOf(draft)}.`, restore);
    changed();
    if (hadFocus)
      focusAfter(list, drafts[Math.min(index, drafts.length - 1)], focusInput);
  }

  function restore(): void {
    if (!removed) return;
    const { draft, index } = removed;
    removed = undefined;
    if (!room()) {
      forget(draft);
      return;
    }
    drafts.splice(Math.min(index, drafts.length), 0, draft);
    say(`Put back ${nameOf(draft)}.`);
    changed();
    focusInput();
  }

  function draw(): void {
    drawChips(list, drafts, sees, remove);
  }

  /** Shows `next` as the chips, with nothing left to undo. */
  function replace(next: Draft[]): void {
    drafts = next;
    removed = undefined;
    status.replaceChildren();
    changed();
  }

  draw();
  return {
    element,
    addFiles,
    addItem,
    inputs() {
      return this.busy() ? undefined : inputsOf(drafts);
    },
    busy: () => drafts.some((d) => d.kind === 'file' && !d.id && !d.error),
    sent(inputs) {
      const ids = new Set(inputs.map((input) => `${input.kind}:${input.id}`));
      // Sent, or refused: neither stays for the next question.
      const gone = drafts.filter(
        (d) => (d.kind === 'file' && d.error) || ids.has(`${d.kind}:${d.id}`),
      );
      gone.forEach(forget);
      replace(drafts.filter((d) => !gone.includes(d)));
    },
    removeLast() {
      const last = drafts.at(-1);
      if (!last) return false;
      remove(last.key);
      return true;
    },
    setSeesPictures(value) {
      if (value === sees) return;
      sees = value;
      draw();
    },
    replaceWith(attachments) {
      const before = drafts;
      replace(attachments.map((a) => storedDraft(a, `a${++made}`)));
      return () => replace(before);
    },
  };
}

/** The chips' list and the line under them that says what happened. */
function attachmentArea() {
  const list = el('ul', { className: 'chat-attachments' });
  list.setAttribute('aria-label', 'Attachments');
  const status = el('p', { className: 'chat-attachment-status' });
  status.setAttribute('role', 'status');
  const element = el(
    'div',
    { className: 'chat-attachment-area' },
    list,
    status,
  );
  return { list, status, element };
}

/** A chip for what a sent question carried, already stored. */
function storedDraft(attachment: ConversationAttachment, key: string): Draft {
  return attachment.kind === 'file'
    ? {
        key,
        kind: 'file',
        name: attachment.name,
        type: attachment.type,
        id: attachment.id,
      }
    : {
        key,
        kind: attachment.kind,
        id: attachment.id,
        title: attachment.title,
      };
}

/** Focus goes to the chip that took a removed one's place, or the box. */
function focusAfter(
  within: HTMLElement,
  next: Draft | undefined,
  focusInput: () => void,
): void {
  const target =
    next &&
    within.querySelector<HTMLElement>(`[data-key="${next.key}"] button`);
  if (target) target.focus();
  else focusInput();
}

function nameOf(draft: Draft): string {
  return draft.kind === 'file' ? draft.name : draft.title || 'Untitled';
}

function kindWord(draft: Draft): string {
  if (draft.kind !== 'file') return ITEM_WORDS[draft.kind];
  if (!draft.type) return 'File';
  return { picture: 'Picture', pdf: 'PDF', text: 'Text' }[draft.type];
}

/** What a chip says beside its name: on its way, refused, or left out. */
function noteOf(draft: Draft, sees: boolean): string | undefined {
  if (draft.kind !== 'file') return undefined;
  if (draft.error) return draft.error;
  if (!draft.id) return draft.shared === undefined ? 'Uploading…' : 'Adding…';
  if (draft.type === 'picture' && !sees)
    return "Left out: this model can't see pictures";
  return undefined;
}

/** A draft's chip: what it is, its name, any note, and its ×. */
function chip(
  draft: Draft,
  sees: boolean,
  onRemove: () => void,
): HTMLLIElement {
  const remover = iconButton('close', `Remove ${nameOf(draft)}`);
  remover.classList.add('small');
  remover.addEventListener('click', onRemove);
  const note = noteOf(draft, sees);
  const item = el(
    'li',
    {
      className: 'chat-attachment',
      title: note ? `${nameOf(draft)}: ${note}` : nameOf(draft),
    },
    ...(draft.kind === 'file' && draft.preview && !draft.error
      ? [
          el('img', {
            className: 'chat-attachment-thumb',
            src: draft.preview,
            alt: '',
          }),
        ]
      : [
          el('span', {
            className: 'chat-attachment-kind',
            textContent: kindWord(draft),
          }),
        ]),
    el('span', {
      className: 'chat-attachment-name',
      textContent: nameOf(draft),
    }),
    ...(note
      ? [el('span', { className: 'chat-attachment-note', textContent: note })]
      : []),
    remover,
  );
  item.dataset['key'] = draft.key;
  if (draft.kind === 'file' && draft.error) item.dataset['state'] = 'refused';
  else if (note) item.dataset['state'] = 'note';
  return item;
}

/** Lets go of a picture's thumbnail once its chip is gone for good. */
function forget(draft: Draft): void {
  if (draft.kind === 'file' && draft.preview)
    URL.revokeObjectURL(draft.preview);
}

/** A chip for `file`: refused at once when Ariadne can't read its kind. */
function fileDraft(file: File, key: string): DraftFile {
  const type = attachedFileType(file);
  return {
    key,
    kind: 'file',
    name: file.name || (type === 'picture' ? 'Pasted picture' : 'File'),
    type,
    ...(type ? {} : { error: UNREADABLE_FILE_TEXT }),
    ...(type === 'picture' && typeof URL.createObjectURL === 'function'
      ? { preview: URL.createObjectURL(file) }
      : {}),
  };
}

/**
 * Stores `file` for `draft`, a picture scaled down first, and says on the
 * draft why when it can't.
 */
async function upload(
  api: Pick<AriadneBridge, 'call'>,
  draft: DraftFile,
  type: AttachedFileType,
  file: File,
): Promise<void> {
  try {
    // A file larger than any upload is refused before it is decoded.
    if (file.size > MAX_UPLOAD_BYTES)
      throw new Error(`Too large: up to ${sizeLabel(MAX_UPLOAD_BYTES)}.`);
    const shrunk = type === 'picture' ? await shrinkPicture(file) : file;
    const most = maxAttachmentBytes(type);
    if (shrunk.size > most)
      throw new Error(`Too large: up to ${sizeLabel(most)}.`);
    const stored = await uploadFile(api, shrunk);
    draft.id = fileIdFromUrl(stored.src);
  } catch (error) {
    draft.error = error instanceof Error ? error.message : String(error);
  }
}

/** Whether `file` is a shared file already among the drafts. */
/** Whether a shared file is already attached or on its way (a refused one can be picked again). */
const picked = (drafts: readonly Draft[], file: File | SharedPick) =>
  !(file instanceof File) &&
  drafts.some(
    (d) => d.kind === 'file' && d.shared === file.path && d.error === undefined,
  );

/** A refused chip of a shared file picked again, which the new try replaces. */
function dropRefused(drafts: Draft[], file: File | SharedPick): void {
  if (file instanceof File) return;
  const refused = drafts.findIndex(
    (d) => d.kind === 'file' && d.shared === file.path,
  );
  if (refused !== -1) drafts.splice(refused, 1);
}

/**
 * A chip for `file`, and the work that stores it, if it can go along: an
 * upload, or for a shared file a copy the host makes.
 */
function startDraft(
  api: Pick<AriadneBridge, 'call'>,
  file: File | SharedPick,
  key: string,
): { draft: DraftFile; storing?: Promise<void> } {
  if (!(file instanceof File)) {
    const draft: DraftFile = {
      key,
      kind: 'file',
      name: file.name,
      type: undefined,
      shared: file.path,
    };
    return { draft, storing: attachShared(api, draft, file) };
  }
  const draft = fileDraft(file, key);
  const { type } = draft;
  return type && !draft.error
    ? { draft, storing: upload(api, draft, type, file) }
    : { draft };
}

/**
 * Asks the host to store a shared file for `draft` and says on the draft
 * how it will be read, or why it can't go along.
 */
async function attachShared(
  api: Pick<AriadneBridge, 'call'>,
  draft: DraftFile,
  file: { projectId: string; path: string },
): Promise<void> {
  try {
    const stored = await api.call('sharedFiles.attach', {
      projectId: file.projectId,
      path: file.path,
    });
    draft.id = stored.id;
    draft.type = stored.type;
    draft.name = stored.name;
  } catch (error) {
    draft.error = errorText(error);
  }
}

/** What the drafts send: stored files and picked items, not refused files. */
function inputsOf(drafts: readonly Draft[]): AttachmentInput[] {
  return drafts.flatMap((draft): AttachmentInput[] => {
    if (draft.kind !== 'file') return [{ kind: draft.kind, id: draft.id }];
    return draft.id && !draft.error
      ? [{ kind: 'file', id: draft.id, name: draft.name }]
      : [];
  });
}

/** Draws the chips, keeping focus on the chip that had it. */
function drawChips(
  list: HTMLElement,
  drafts: readonly Draft[],
  sees: boolean,
  remove: (key: string) => void,
): void {
  const focused = document.activeElement;
  const focusedKey =
    focused instanceof HTMLElement && list.contains(focused)
      ? focused.closest<HTMLElement>('[data-key]')?.dataset['key']
      : undefined;
  list.replaceChildren(
    ...drafts.map((draft) => chip(draft, sees, () => remove(draft.key))),
  );
  list.hidden = drafts.length === 0;
  if (focusedKey)
    list
      .querySelector<HTMLElement>(`[data-key="${focusedKey}"] button`)
      ?.focus();
}

/** Says what just happened to the attachments, with Undo when it can. */
function sayIn(status: HTMLElement, text: string, undo?: () => void): void {
  status.replaceChildren(
    text,
    ...(undo ? [' ', button('Undo', undo, { className: 'quiet small' })] : []),
  );
}
