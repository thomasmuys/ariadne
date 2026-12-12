import type {
  MailConversationMessage,
  MailConversationSummary,
  MailFolderInfo,
  MailMessage,
  MailSummary,
} from '@ariadne/contracts';

const ANN = { name: 'Ann Lee', address: 'ann@example.com' };

/** An unread inbox message from Ann, as lists hold it. */
function mailSummary(id: number, fields: Partial<MailSummary>): MailSummary {
  return {
    id,
    folder: 'inbox',
    from: ANN,
    subject: `Subject ${id}`,
    date: '2026-12-10T09:00:00.000Z',
    seen: false,
    triage: null,
    summary: null,
    replied: false,
    messageId: `<m${id}@example.com>`,
    ...fields,
  };
}

/** A conversation of one unread message from Ann, as `mail.list` gives it. */
export function mailRow(
  id: number,
  fields: Partial<MailConversationSummary> = {},
): MailConversationSummary {
  const row = mailSummary(id, fields);
  return {
    ...row,
    count: 1,
    unread: row.seen ? 0 : 1,
    people: [row.from],
    messageIds: row.messageId === null ? [] : [row.messageId],
    ...fields,
  };
}

/** One read message of an open conversation, as `mail.conversation` gives it. */
export function mailItem(
  id: number,
  fields: Partial<MailConversationMessage> = {},
): MailConversationMessage {
  return {
    ...mailSummary(id, { seen: true }),
    recipients: 'me@example.com',
    drafted: false,
    ...fields,
  };
}

/** Message `id` opened, as `mail.get` gives it: text only, no files. */
export function mailMessage(
  id: number,
  fields: Partial<MailMessage> = {},
): MailMessage {
  const row = mailSummary(id, { seen: true });
  return {
    ...row,
    to: 'me@example.com',
    cc: '',
    text: `Text of ${id}`,
    html: null,
    remoteImages: false,
    truncated: false,
    unsubscribe: null,
    attachments: [],
    reply: {
      kind: 'reply',
      to: 'Ann Lee <ann@example.com>',
      cc: '',
      bcc: '',
      subject: `Re: Subject ${id}`,
      draft: null,
      replyTo: null,
      repliedAt: null,
      forwardedAt: null,
    },
    ...fields,
  };
}

/** An account's folders as `mail.folders` gives them: well-known ones, then the user's. */
export function mailFolders(): MailFolderInfo[] {
  const folder = (
    id: number,
    name: string,
    role: MailFolderInfo['role'],
    fields: Partial<MailFolderInfo> = {},
  ): MailFolderInfo => ({
    id,
    key: role === 'inbox' ? 'inbox' : `folder:${id}`,
    path: role === 'inbox' ? 'INBOX' : name,
    name,
    role,
    depth: 0,
    selectable: true,
    unread: 0,
    total: 0,
    listed: 0,
    ...fields,
  });
  return [
    folder(1, 'Inbox', 'inbox', { unread: 1, total: 3 }),
    folder(2, 'Drafts', 'drafts', { total: 1 }),
    folder(3, 'Sent', 'sent', { total: 40 }),
    folder(4, 'Archive', 'archive', { unread: 2, total: 250, listed: 100 }),
    folder(5, 'Trash', 'trash'),
    folder(6, 'Projects', null, { selectable: false }),
    folder(7, 'Cave', null, { path: 'Projects/Cave', depth: 1, total: 2 }),
  ];
}
