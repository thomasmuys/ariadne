import { z } from 'zod';
import { MailFolder } from './mail-folder-key.ts';
import { MAX_MAIL_FIELD_CHARS } from './mail.ts';
import { NoParams } from './no-params.ts';

/**
 * The account's folders: Inbox, Drafts, Sent, Archive, Trash and the
 * user's own, as the mail server lists them. Their names come from the
 * server, so they are untrusted and kept short.
 */

/** Most folders the host lists; an account with more shows the first. */
export const MAX_MAIL_FOLDERS = 500;

/** Messages a browsed folder lists at first, and adds per page as it scrolls. */
export const MAIL_FOLDER_PAGE = 100;

/** Most messages the host keeps of one browsed folder: its newest. */
export const MAX_MAIL_FOLDER_MESSAGES = 5_000;

/** Longest folder path the host keeps, in characters. */
export const MAX_MAIL_FOLDER_PATH = 1_000;

/** Deepest a folder shows indented under its parents. */
export const MAX_MAIL_FOLDER_DEPTH = 8;

/** What a folder is for, from its special use or a well-known name. */
export const MailFolderRole = z.enum([
  'inbox',
  'drafts',
  'sent',
  'archive',
  'trash',
  'junk',
]);
export type MailFolderRole = z.infer<typeof MailFolderRole>;

export const MailFolderId = z.number().int().positive();

/** One of the account's folders, as the folder list shows it. */
export const MailFolderInfo = z.object({
  id: MailFolderId,
  /** The key its messages are kept under: `inbox`, or `folder:<id>`. */
  key: MailFolder,
  /** Its full path on the server, such as `Projects/2026`. */
  path: z.string().max(MAX_MAIL_FOLDER_PATH),
  /** Its own name, without its parents', as the list shows it. */
  name: z.string().max(MAX_MAIL_FIELD_CHARS),
  role: MailFolderRole.nullable(),
  /** How many parents it has, which the list indents it by. */
  depth: z.number().int().min(0).max(MAX_MAIL_FOLDER_DEPTH),
  /** A folder that only holds others (`\Noselect`) can't be opened. */
  selectable: z.boolean(),
  /** Unread messages, as the server counts them and read in Ariadne since. */
  unread: z.number().int().nonnegative(),
  /** Messages in it on the server. */
  total: z.number().int().nonnegative(),
  /** Messages Ariadne keeps of it; 0 until it is opened. */
  listed: z.number().int().nonnegative(),
});
export type MailFolderInfo = z.infer<typeof MailFolderInfo>;

/** The well-known folders first, in this order; then the rest, as listed. */
export const FOLDER_ROLE_ORDER: readonly MailFolderRole[] = [
  'inbox',
  'drafts',
  'sent',
  'archive',
  'junk',
  'trash',
];

export const MailFolderMethods = {
  /** The account's folders, well-known ones first, as of the last check. */
  'mail.folders': {
    params: NoParams,
    result: z.array(MailFolderInfo),
  },
  /**
   * Reads a folder from the server now: new messages in, gone ones out,
   * read flags. `more` keeps one more page of older messages. The
   * status's `loading` shows how far it got; `mail.changed` says when it
   * is done. Opening the inbox checks it as Check now does.
   */
  'mail.openFolder': {
    params: z.object({ id: MailFolderId, more: z.boolean().optional() }),
    result: z.object({
      listed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
  },
} as const;
