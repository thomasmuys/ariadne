import type {
  MailConversationMessage,
  MailConversationSummary,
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
