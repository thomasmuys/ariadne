import {
  IMAGE_TYPES,
  MAX_ATTACHMENT_TEXT_CHARS,
  MAX_PDF_BYTES,
  MAX_PICTURE_BYTES,
  MAX_QUESTION_PICTURE_BYTES,
  MAX_TEXT_FILE_BYTES,
  seesPictures,
  sizeLabel,
  UNREADABLE_FILE_TEXT,
  type AssistantChoice,
  type AttachedFileType,
  type AttachmentInput,
  type ConversationAttachment,
  type ImageType,
} from '@ariadne/contracts';
import type { FileStore } from '../files/store.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import { storedMarkdown } from '../stored-markdown.ts';
import { readTask } from '../tasks/mcp.ts';
import type { TaskStore } from '../tasks/store.ts';
import { pdfText } from './pdf-text/pdf-text.ts';

/** What reads attachments: the stores they come from. */
export interface AttachmentSources {
  files?: Pick<FileStore, 'info' | 'read'> | undefined;
  pages: PageStore;
  tasks: TaskStore;
  /** A conversation's title and its messages as text, or undefined once gone. */
  conversation(id: string): { title: string; text: string } | undefined;
}

/**
 * An attachment of the question being sent: as the question keeps it, and
 * what the model reads of it. A page, task or conversation is read as it
 * is now; a file's text is read once the reply starts (`fileText`).
 */
export interface Attached {
  attachment: ConversationAttachment;
  /** The item's content as Markdown; files have none yet. */
  content?: string | undefined;
}

/**
 * How a file a question carries is read, from the type its bytes have;
 * refused in words for the user when it is too large or can't be read.
 */
export function attachedFileTypeOf(
  files: AttachmentSources['files'],
  id: string,
  name: string,
): { type: AttachedFileType; size: number } {
  const info = files?.info(id);
  if (!info)
    throw new RpcError(
      'bad_request',
      `${name} is no longer stored. Attach it again.`,
    );
  const tooLarge = (most: number, what: string) =>
    new RpcError(
      'bad_request',
      `${name} is too large: ${what} up to ${sizeLabel(most)} can be attached.`,
    );
  if ((IMAGE_TYPES as readonly string[]).includes(info.type)) {
    if (info.size > MAX_PICTURE_BYTES)
      throw tooLarge(MAX_PICTURE_BYTES, 'pictures');
    return { type: 'picture', size: info.size };
  }
  if (info.type === 'application/pdf') {
    if (info.size > MAX_PDF_BYTES) throw tooLarge(MAX_PDF_BYTES, 'PDFs');
    return { type: 'pdf', size: info.size };
  }
  if (info.type === 'application/octet-stream') {
    if (info.size > MAX_TEXT_FILE_BYTES)
      throw tooLarge(MAX_TEXT_FILE_BYTES, 'text files');
    if (textOf(files?.read(id, 0, info.size).data) !== undefined)
      return { type: 'text', size: info.size };
  }
  throw new RpcError(
    'bad_request',
    `${name} can't be read. ${UNREADABLE_FILE_TEXT}`,
  );
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
/** How much of a file's start is looked at for a zero byte. */
const BINARY_CHECK_BYTES = 8 * 1024;

/** `bytes` as UTF-8 text, or undefined when they are not text. */
function textOf(bytes: Uint8Array | undefined): string | undefined {
  if (!bytes || bytes.subarray(0, BINARY_CHECK_BYTES).includes(0))
    return undefined;
  try {
    return utf8.decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
}

/**
 * Checks each attachment of a question about to be sent to `ai`, and reads
 * the pages, tasks and conversations it names. Refuses, in words for the
 * user, a file that is gone, too large or not readable, and an item that
 * is gone. The same attachment twice counts once. Pictures `ai` can't see
 * are kept but left out.
 */
export function attach(
  sources: AttachmentSources,
  inputs: readonly AttachmentInput[],
  ai: AssistantChoice,
): Attached[] {
  const seen = new Set<string>();
  const attached: Attached[] = [];
  for (const input of inputs) {
    const key = `${input.kind}:${input.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    attached.push(attachOne(sources, input, ai));
  }
  const pictureBytes = attached.reduce(
    (sum, { attachment: a }) =>
      sum + (a.kind === 'file' && a.type === 'picture' ? a.size : 0),
    0,
  );
  if (pictureBytes > MAX_QUESTION_PICTURE_BYTES)
    throw new RpcError(
      'bad_request',
      `The pictures add up to ${sizeLabel(pictureBytes)}; one question can carry up to ${sizeLabel(MAX_QUESTION_PICTURE_BYTES)}. Remove some and send again.`,
    );
  return attached;
}

function attachOne(
  sources: AttachmentSources,
  input: AttachmentInput,
  ai: AssistantChoice,
): Attached {
  const { pages, tasks } = sources;
  const gone = (what: string) =>
    new RpcError(
      'bad_request',
      `An attached ${what} was deleted. Remove it and send again.`,
    );
  switch (input.kind) {
    case 'file': {
      const { type, size } = attachedFileTypeOf(
        sources.files,
        input.id,
        input.name,
      );
      const leftOut = type === 'picture' && !seesPictures(ai);
      return {
        attachment: {
          kind: 'file',
          id: input.id,
          name: input.name,
          type,
          size,
          leftOut,
        },
      };
    }
    case 'page': {
      const page = pages.list().find((p) => p.id === input.id);
      if (!page) throw gone('page');
      const content = storedMarkdown(pages.load(page.id), { pages, tasks });
      const title = page.title || 'Untitled';
      return { attachment: { kind: 'page', id: page.id, title }, content };
    }
    case 'task': {
      const task = tasks.list().find((t) => t.id === input.id);
      if (!task) throw gone('task');
      const read = readTask({ tasks, pages }, task.id).content[0];
      return {
        attachment: {
          kind: 'task',
          id: task.id,
          title: `${task.key} ${task.title || 'Untitled'}`,
        },
        content: read?.type === 'text' ? read.text : undefined,
      };
    }
    case 'conversation': {
      const found = sources.conversation(input.id);
      if (!found) throw gone('conversation');
      return {
        attachment: { kind: 'conversation', id: input.id, title: found.title },
        content: found.text,
      };
    }
  }
}

/** A file's text for the model, cut to size, or why it has none. */
export type FileText = { text: string; cut: boolean } | { problem: string };

/**
 * The text of an attached PDF or text file, read from its stored bytes.
 * A PDF is read in a thread of its own (`pdfText`).
 */
export async function fileText(
  files: Pick<FileStore, 'info' | 'read'> | undefined,
  { id, type }: { id: string; type: AttachedFileType },
  signal?: AbortSignal,
): Promise<FileText> {
  const info = files?.info(id);
  if (!files || !info) return { problem: 'It is no longer stored.' };
  const bytes = files.read(id, 0, info.size).data;
  return readText(bytes, type === 'pdf', signal);
}

/** Bytes that start like a PDF. */
const isPdf = (bytes: Uint8Array): boolean =>
  Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';

/**
 * The text of a file's bytes, a PDF's (told by its first bytes) read in a
 * thread of its own, cut to what a model is sent of one file.
 */
export const bytesText = (
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<FileText> => readText(bytes, isPdf(bytes), signal);

async function readText(
  bytes: Uint8Array,
  pdf: boolean,
  signal: AbortSignal | undefined,
): Promise<FileText> {
  if (pdf) {
    const read = await pdfText(bytes, {
      maxChars: MAX_ATTACHMENT_TEXT_CHARS,
      signal,
    });
    return 'problem' in read ? read : { text: read.text, cut: read.cut };
  }
  const text = textOf(bytes);
  if (text === undefined) return { problem: 'It is not text.' };
  return {
    text: text.slice(0, MAX_ATTACHMENT_TEXT_CHARS),
    cut: text.length > MAX_ATTACHMENT_TEXT_CHARS,
  };
}

/** A picture as models take it: its type and its bytes in base64. */
export interface Picture {
  mediaType: ImageType;
  data: string;
}

/** An attached picture's bytes, or undefined once it is gone. */
export function pictureOf(
  files: Pick<FileStore, 'info' | 'read'> | undefined,
  id: string,
): Picture | undefined {
  const info = files?.info(id);
  if (!files || !info) return undefined;
  const mediaType = IMAGE_TYPES.find((type) => type === info.type);
  if (!mediaType) return undefined;
  const data = Buffer.from(files.read(id, 0, info.size).data).toString(
    'base64',
  );
  return { mediaType, data };
}
