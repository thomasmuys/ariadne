import { z } from 'zod';
import type { AssistantChoice } from './conversations.ts';
import { FileId, MAX_UPLOAD_BYTES } from './files.ts';

/*
 * What the user attaches to a question: files and pictures they drop,
 * paste or pick, and pages, tasks and conversations they pick with `@`.
 * Files are stored like any other (`files.begin`), so they stay with the
 * message and go into backups; the host reads them again from their bytes,
 * since a name or type a client sends is only a label.
 */

/** Most attachments one question carries. */
export const MAX_ATTACHMENTS = 10;

/** Longest file name kept for an attachment. */
export const MAX_ATTACHMENT_NAME_CHARS = 255;

/**
 * Largest picture sent to a model, in bytes: its base64 form stays under
 * the 5 MB a picture may take. The app scales larger ones down first.
 */
export const MAX_PICTURE_BYTES = 3_750_000;

/**
 * Most bytes of pictures one question carries: with the text, the request
 * a model gets stays under the 32 MB its makers take.
 */
export const MAX_QUESTION_PICTURE_BYTES = 15_000_000;

/** Longest side, in pixels, the app scales a picture down to. */
export const MAX_PICTURE_SIDE = 2048;

/** Largest PDF read, in bytes: the most a stored file can be. */
export const MAX_PDF_BYTES = MAX_UPLOAD_BYTES;

/** Largest text file read, in bytes. */
export const MAX_TEXT_FILE_BYTES = 1024 * 1024;

/** Most text kept from one file; the rest is cut and the model told so. */
export const MAX_ATTACHMENT_TEXT_CHARS = 100_000;

/** How the host reads an attached file. */
export const AttachedFileType = z.enum(['picture', 'pdf', 'text']);
export type AttachedFileType = z.infer<typeof AttachedFileType>;

/** Items `@` picks: their content is read when the question is sent. */
export const AttachedItemKind = z.enum(['page', 'task', 'conversation']);
export type AttachedItemKind = z.infer<typeof AttachedItemKind>;

const AttachmentName = z
  .string()
  .max(MAX_ATTACHMENT_NAME_CHARS)
  .transform((name) => name.replace(/\p{Cc}+/gu, ' ').trim())
  .pipe(z.string().min(1));

/** What `conversations.send` takes for each attachment. */
export const AttachmentInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), id: FileId, name: AttachmentName }),
  z.object({ kind: AttachedItemKind, id: z.uuid() }),
]);
export type AttachmentInput = z.infer<typeof AttachmentInput>;

/** An attachment as a question keeps it. */
export const ConversationAttachment = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('file'),
    id: FileId,
    name: z.string(),
    type: AttachedFileType,
    size: z.number().int().positive(),
    /**
     * A picture the model that answered could not see, so it was left out;
     * a file whose text could not be read.
     */
    leftOut: z.boolean(),
  }),
  z.object({
    kind: AttachedItemKind,
    id: z.uuid(),
    /** As titled when the question was sent; a task's starts with its key. */
    title: z.string(),
  }),
]);
export type ConversationAttachment = z.infer<typeof ConversationAttachment>;

/**
 * Whether `choice` can see pictures: Claude, ChatGPT models through Codex
 * and Gemini do; the other tools and local models get the rest of the
 * question without them. Left out, Claude Code's own default.
 */
export function seesPictures(choice: AssistantChoice | undefined): boolean {
  const provider = choice?.provider ?? 'claude';
  return provider === 'claude' || provider === 'codex' || provider === 'gemini';
}

/** Picture types a model is sent, as the app labels them. */
const PICTURE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** File name endings read as text, for files the system gives no type. */
const TEXT_ENDINGS = new Set(
  (
    'txt md markdown csv tsv json jsonl yaml yml toml ini cfg conf log xml html htm css ' +
    'js mjs cjs ts tsx jsx py rb go rs java kt swift c h cpp hpp cs php sh bash zsh ps1 ' +
    'sql graphql proto r lua pl scala dart vue svelte tex rst org adoc env gitignore'
  ).split(' '),
);

/**
 * How a file the user picked will be read, from its name and the type the
 * system gives it, or undefined when Ariadne can't read it. Only a first
 * guess for the chip: the host checks the bytes.
 */
export function attachedFileType(file: {
  name: string;
  type: string;
}): AttachedFileType | undefined {
  const mime = file.type.toLowerCase();
  if (PICTURE_MIME.includes(mime)) return 'picture';
  if (mime === 'application/pdf') return 'pdf';
  const ending = file.name.toLowerCase().split('.').pop() ?? '';
  if (ending === 'pdf' && !mime) return 'pdf';
  if (mime.startsWith('text/') || TEXT_ENDINGS.has(ending)) return 'text';
  if (mime === 'application/json' || mime === 'application/xml') return 'text';
  return undefined;
}

/** Largest file of `type` the host reads, in bytes. */
export function maxAttachmentBytes(type: AttachedFileType): number {
  if (type === 'picture') return MAX_PICTURE_BYTES;
  if (type === 'pdf') return MAX_PDF_BYTES;
  return MAX_TEXT_FILE_BYTES;
}

/** Said of a file Ariadne can't read. */
export const UNREADABLE_FILE_TEXT =
  'The assistant reads pictures, PDFs and text files.';
