import { MailFolder, MailTriage, type MailSummary } from '@ariadne/contracts';
import type { mailMessages } from '../db/mail-schema.ts';

/** A message's whole stored row. */
export type MessageRow = typeof mailMessages.$inferSelect;

export function folderOf(value: string): MailFolder {
  return MailFolder.safeParse(value).data ?? 'inbox';
}

/** Each message once: a copy in Sent of one in the inbox goes. */
export function onceEach(rows: readonly MessageRow[]): MessageRow[] {
  const inInbox = new Set(
    rows.filter((row) => row.folder === 'inbox').map((row) => row.messageId),
  );
  return rows.filter(
    (row) =>
      row.folder === 'inbox' || !row.messageId || !inInbox.has(row.messageId),
  );
}

export function toSummary(row: MessageRow): MailSummary {
  return {
    id: row.id,
    folder: folderOf(row.folder),
    from: { name: row.fromName, address: row.fromAddress },
    subject: row.subject,
    date: row.date,
    seen: row.seen,
    triage: MailTriage.safeParse(row.triage).data ?? null,
    summary: row.summary,
    replied: row.repliedAt !== null,
    messageId: row.messageId || null,
  };
}

/** A message's list fields alone, without what the host keeps beside them. */
export function summaryOf(row: MailSummary): MailSummary {
  const {
    id,
    folder,
    from,
    subject,
    date,
    seen,
    triage,
    summary,
    replied,
    messageId,
  } = row;
  return {
    id,
    folder,
    from,
    subject,
    date,
    seen,
    triage,
    summary,
    replied,
    messageId,
  };
}
