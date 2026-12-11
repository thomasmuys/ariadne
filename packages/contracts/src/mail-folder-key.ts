import { z } from 'zod';

/**
 * Where a kept message is: the inbox; `sent`, the newest of the Sent
 * folder kept so conversations show the user's own replies; or
 * `folder:<id>`, one of the account's folders the user browsed (see
 * `MailFolderInfo`).
 */
export type MailFolder = 'inbox' | 'sent' | `folder:${number}`;

const MAIL_FOLDER_PATTERN = /^(?:inbox|sent|folder:[1-9]\d{0,9})$/;

export const MailFolder = z.custom<MailFolder>(
  (value) => typeof value === 'string' && MAIL_FOLDER_PATTERN.test(value),
  'Give inbox, sent or folder:<id>',
);

/** The key of browsed folder `id`'s messages. */
export function folderKey(id: number): MailFolder {
  return `folder:${id}`;
}

/** The folder id in a `folder:<id>` key; undefined for the inbox or Sent. */
export function folderIdOf(key: MailFolder): number | undefined {
  return key.startsWith('folder:') ? Number(key.slice(7)) : undefined;
}
