import { z } from 'zod';
import { AiChoice } from './models.ts';
import { NoParams } from './no-params.ts';
import { MAX_NARROWED_HITS, SearchSpan } from './search-scope.ts';

/**
 * Mail: one IMAP account whose inbox the host keeps a list of. Its secret
 * (an app password, or a Microsoft sign-in) never touches the workspace:
 * the desktop app keeps it in the OS keychain and hands the host what it
 * needs, which the host holds in memory only. Everything a message
 * carries is untrusted.
 */

/** Longest subject, sender name or address the host keeps, in characters. */
export const MAX_MAIL_FIELD_CHARS = 500;

/** Most messages the host keeps a list of: the newest in the inbox. */
export const MAX_MAIL_MESSAGES = 500;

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

const ServerName = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$/, 'Give the server name, like imap.gmail.com');
const Port = z.number().int().min(1).max(65_535);

/** The server replies are sent through, with the same user and password. */
export const SmtpServer = z.object({ host: ServerName, port: Port });
export type SmtpServer = z.infer<typeof SmtpServer>;

/**
 * How the account signs in: with an app password, or with a Microsoft
 * account (Outlook.com, Microsoft 365) through OAuth, whose servers no
 * longer take app passwords.
 */
export const MailSignIn = z.enum(['password', 'microsoft']);
export type MailSignIn = z.infer<typeof MailSignIn>;

/** The IMAP server and user name, without the password. */
export const MailAccount = z.object({
  host: ServerName,
  port: Port,
  user: z.string().trim().min(1).max(320),
  /** Null for an account connected before replies could be sent. */
  smtp: SmtpServer.nullable(),
  signIn: MailSignIn.default('password'),
});
export type MailAccount = z.infer<typeof MailAccount>;

/**
 * What signs in to the servers: the app password, or for a Microsoft
 * account a short-lived access token. Microsoft's tokens run to a few KB.
 */
export const MailSecret = z.string().min(1).max(16_000);

/** What the app sends to connect: the account and its secret. */
export const MailLogin = z.object({
  account: MailAccount,
  secret: MailSecret,
});
export type MailLogin = z.infer<typeof MailLogin>;

/**
 * Where the mail account stands: `none` before one is connected, `locked`
 * while the host waits for the app to hand it the password, `syncing`,
 * `ready`, or `error` with words the user can act on.
 */
export const MailState = z.enum([
  'none',
  'locked',
  'syncing',
  'ready',
  'error',
]);
export type MailState = z.infer<typeof MailState>;

export const MailStatus = z.object({
  account: MailAccount.nullable(),
  state: MailState,
  error: z.string().optional(),
  /** When the inbox last synced. */
  syncedAt: z.iso.datetime().nullable(),
  /**
   * Unread messages in the kept inbox list, which the sidebar counts.
   * Left out by hosts from before the count.
   */
  unread: z.number().int().nonnegative().optional(),
  /** A browsed folder being read from the server: how far it got. */
  loading: z
    .object({
      folder: MailFolder,
      done: z.number().int().nonnegative(),
      of: z.number().int().nonnegative(),
    })
    .optional(),
});
export type MailStatus = z.infer<typeof MailStatus>;

export const MailMessageId = z.number().int().positive();
export type MailMessageId = z.infer<typeof MailMessageId>;

/**
 * A message's Message-ID header, angle brackets included. Pages link to a
 * message by it, since the inbox's own ids change when it resyncs. The
 * sender writes it, so it is untrusted and kept short.
 */
export const MessageIdHeader = z.string().regex(/^<[^<>\s]{1,250}>$/);

/** How a page links to a message: `[Subject](ariadne:mail/<Message-ID>)`. */
export const MESSAGE_LINK_PREFIX = 'ariadne:mail/';

/**
 * The link to a message, its Message-ID without the brackets and encoded,
 * parentheses too, so the address cannot end a Markdown link early.
 */
export function messageLinkHref(messageId: string): string {
  const encoded = encodeURIComponent(messageId.slice(1, -1)).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${MESSAGE_LINK_PREFIX}${encoded}`;
}

/** The Message-ID in a link made by `messageLinkHref`, or undefined. */
export function messageIdFromLink(href: string): string | undefined {
  if (!href.startsWith(MESSAGE_LINK_PREFIX) || href.length > 2_000)
    return undefined;
  let bare: string;
  try {
    bare = decodeURIComponent(href.slice(MESSAGE_LINK_PREFIX.length));
  } catch {
    return undefined;
  }
  const id = `<${bare}>`;
  return MessageIdHeader.safeParse(id).success ? id : undefined;
}

export const MailAddress = z.object({
  name: z.string(),
  address: z.string(),
});
export type MailAddress = z.infer<typeof MailAddress>;

/** What triage made of a message. */
export const MailTriage = z.enum(['needs_reply', 'fyi', 'newsletter']);
export type MailTriage = z.infer<typeof MailTriage>;

/** Longest one-line summary triage keeps, in characters. */
export const MAX_MAIL_SUMMARY_CHARS = 200;

/** Most messages kept from the account's Sent folder: the newest. */
export const MAX_MAIL_SENT_MESSAGES = 200;

/** A message as the inbox lists it. */
export const MailSummary = z.object({
  id: MailMessageId,
  folder: MailFolder,
  from: MailAddress,
  subject: z.string(),
  date: z.iso.datetime(),
  /** Opened in Ariadne or marked seen on the server. */
  seen: z.boolean(),
  /** Null until triage has looked at it. */
  triage: MailTriage.nullable(),
  /** Triage's one-line summary; written by the model, so untrusted. */
  summary: z.string().nullable(),
  /** A reply was sent from Ariadne. */
  replied: z.boolean(),
  /** The Message-ID header pages link by; null when the message has none. */
  messageId: MessageIdHeader.nullable(),
});
export type MailSummary = z.infer<typeof MailSummary>;

/** Most Message-IDs a conversation's row carries. */
export const MAX_MAIL_CONVERSATION_IDS = 100;

/** Most people a conversation's row names. */
export const MAX_MAIL_PEOPLE = 4;

/**
 * A conversation as the inbox lists it: a message and the replies to it,
 * from the inbox and the Sent folder, as one row. Its `id` is its first
 * inbox message's, which stays as new mail comes in; the rest of the row
 * is its newest message's, with its newest inbox message's triage.
 */
export const MailConversationSummary = MailSummary.extend({
  /** Messages in it, the user's own from Sent included. */
  count: z.number().int().positive(),
  /** Unread inbox messages in it; `seen` is true when there are none. */
  unread: z.number().int().nonnegative(),
  /** Who wrote in it, first to write first, each once; capped. */
  people: z.array(MailAddress).max(MAX_MAIL_PEOPLE),
  /** Its messages' Message-IDs, which pages link by; the newest, capped. */
  messageIds: z.array(MessageIdHeader).max(MAX_MAIL_CONVERSATION_IDS),
  /** To and Cc of its newest message, which Sent and Drafts show. */
  recipients: z.string().optional(),
});
export type MailConversationSummary = z.infer<typeof MailConversationSummary>;

/** One message of an open conversation, before its body is fetched. */
export const MailConversationMessage = MailSummary.extend({
  /** To and Cc on one line, as the headers have them. */
  recipients: z.string(),
  /** A reply or forward to it is being written: the reader opens it. */
  drafted: z.boolean(),
});
export type MailConversationMessage = z.infer<typeof MailConversationMessage>;

/**
 * An open conversation: its messages, oldest first, each `seen` as it was
 * before this opening marked them read.
 */
export const MailConversation = z.object({
  id: MailMessageId,
  /** Where it is listed: the inbox, or the browsed folder it is in. */
  folder: MailFolder,
  subject: z.string(),
  messages: z.array(MailConversationMessage).min(1),
  /** Its newest message in `folder`, which Reply answers. */
  replyTo: MailMessageId,
});
export type MailConversation = z.infer<typeof MailConversation>;

/** Longest reply the user can send, in characters. */
export const MAX_MAIL_REPLY_CHARS = 20_000;

export const MailReplyText = z.string().max(MAX_MAIL_REPLY_CHARS);

/** What answering a message does: reply to the sender, to everyone, or forward it. */
export const MailReplyKind = z.enum(['reply', 'replyAll', 'forward']);
export type MailReplyKind = z.infer<typeof MailReplyKind>;

/** Longest To, Cc or Bcc field a draft keeps, in characters. */
export const MAX_MAIL_RECIPIENT_FIELD_CHARS = 20_000;

const RecipientField = z.string().max(MAX_MAIL_RECIPIENT_FIELD_CHARS);

/**
 * What a reply or forward is and who it goes to, as the fields hold it:
 * addresses cut by commas, `Ann Lee <ann@example.com>` or the bare address.
 */
export const MailReplyHead = z.object({
  kind: MailReplyKind,
  to: RecipientField,
  cc: RecipientField,
  bcc: RecipientField,
  /** The agent or assistant that wrote the draft, until the user saves it. */
  writtenBy: z.string().max(200).optional(),
});
export type MailReplyHead = z.infer<typeof MailReplyHead>;

/**
 * A reply to a message, or a forward of it: who it goes to (the saved
 * draft's fields, else taken from the message's headers, never from the
 * model), its subject, and the saved draft.
 */
export const MailReply = MailReplyHead.extend({
  subject: z.string(),
  /** Null when there is no draft. */
  draft: MailReplyText.nullable(),
  /** The address the message asks replies to go to, when not its sender's. */
  replyTo: MailAddress.nullable(),
  /** When a reply was sent from Ariadne. */
  repliedAt: z.iso.datetime().nullable(),
  /** When it was forwarded from Ariadne. */
  forwardedAt: z.iso.datetime().nullable(),
});
export type MailReply = z.infer<typeof MailReply>;

/** Most addresses a new mail goes to. */
export const MAX_MAIL_RECIPIENTS = 50;

/**
 * One mail address: a local part and a domain, with no spaces, control
 * characters, commas, semicolons, quotes or angle brackets that would let
 * it name a second recipient.
 */
const MAIL_ADDRESS_PATTERN = /^[^\s\p{Cc},;<>@"]+@[^\s\p{Cc},;<>@"]+$/u;

/** Whether `text` is one mail address the host will send to. */
export function isMailAddress(text: string): boolean {
  return text.length <= 320 && MAIL_ADDRESS_PATTERN.test(text);
}

const Addresses = z
  .array(
    z.string().refine(isMailAddress, 'Give each address like name@example.com'),
  )
  .max(MAX_MAIL_RECIPIENTS);

/** Who a mail goes to: To, Cc, and Bcc, whom the others don't see. */
export const MailRecipients = z.object({
  to: Addresses,
  cc: Addresses,
  bcc: Addresses,
});
export type MailRecipients = z.infer<typeof MailRecipients>;

/** Every address a mail goes to, To, Cc and Bcc together. */
export function allRecipients<T>({
  to,
  cc,
  bcc,
}: {
  to: readonly T[];
  cc: readonly T[];
  bcc: readonly T[];
}): T[] {
  return [...to, ...cc, ...bcc];
}

/** Says when a mail goes to nobody, or to more than a mail can. */
function checkRecipients(
  recipients: MailRecipients,
  context: z.RefinementCtx,
): void {
  const count = allRecipients(recipients).length;
  if (count === 0)
    context.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'Add an address to send to',
    });
  if (count > MAX_MAIL_RECIPIENTS)
    context.addIssue({
      code: 'custom',
      path: ['to'],
      message: `A mail can go to at most ${MAX_MAIL_RECIPIENTS} addresses`,
    });
}

const SomeText = MailReplyText.refine(
  (text) => text.trim().length > 0,
  'Write something to send first',
);

/** A new mail the user wrote: not a reply to anything in the inbox. */
export const MailNew = MailRecipients.extend({
  subject: z.string().max(MAX_MAIL_FIELD_CHARS),
  text: SomeText,
  /** The kept draft it was written in, which goes once the mail is sent. */
  draftId: z.uuid().optional(),
}).superRefine(checkRecipients);
export type MailNew = z.infer<typeof MailNew>;

/**
 * A reply or forward going out: the message it answers, its kind, who it
 * goes to and the user's text. A forward may go without words of its own.
 */
export const MailReplySend = MailRecipients.extend({
  id: MailMessageId,
  kind: MailReplyKind,
  text: MailReplyText,
}).superRefine((send, context) => {
  checkRecipients(send, context);
  if (send.kind !== 'forward' && !send.text.trim())
    context.addIssue({
      code: 'custom',
      path: ['text'],
      message: 'Write a reply first',
    });
});
export type MailReplySend = z.infer<typeof MailReplySend>;

/** Most messages one mail search returns. */
export const MAX_MAIL_SEARCH_HITS = MAX_NARROWED_HITS;

/**
 * A message search found: its list row, and a snippet with the matched
 * words between `MATCH_START` and `MATCH_END`. Plain text, never HTML.
 */
export const MailSearchHit = MailSummary.pick({
  id: true,
  folder: true,
  from: true,
  subject: true,
  date: true,
  seen: true,
}).extend({
  snippet: z.string(),
  /** The folder's name for a message outside the inbox; null in the inbox. */
  place: z.string().nullable(),
});
export type MailSearchHit = z.infer<typeof MailSearchHit>;

/** Largest message body the host fetches, in bytes. */
export const MAX_MAIL_SOURCE_BYTES = 5_000_000;

/** A message opened: its text, and its HTML made safe to show in a sandbox. */
export const MailMessage = MailSummary.extend({
  /** To and Cc, each on one line as the headers have them. */
  to: z.string(),
  cc: z.string(),
  /** The plain text, from the message's text part or its HTML. */
  text: z.string(),
  /** Sanitised HTML with remote images taken out; null for text-only mail. */
  html: z.string().nullable(),
  /** The HTML loads images from the web, so the reader can offer them. */
  remoteImages: z.boolean(),
  /** The message was too large to fetch in full. */
  truncated: z.boolean(),
  attachments: z.array(z.object({ name: z.string(), size: z.number() })),
  reply: MailReply,
});
export type MailMessage = z.infer<typeof MailMessage>;

/** Most unread messages one press of Triage looks at, newest first. */
export const MAX_MAIL_TRIAGE = 50;

/** What a press of Triage did. */
export const MailTriageResult = z.object({
  triaged: z.number().int().nonnegative(),
  /** Messages the model gave no usable answer for. */
  skipped: z.number().int().nonnegative(),
  /** Why triage stopped early, in words for the user. */
  error: z.string().optional(),
});
export type MailTriageResult = z.infer<typeof MailTriageResult>;

/** Where a message can go out of the inbox: the archive or the Trash. */
export const MailMoveTo = z.enum(['archive', 'trash']);
export type MailMoveTo = z.infer<typeof MailMoveTo>;

/** Where Move to… sends a conversation: the archive, the Trash or a folder by id. */
export const MailMoveTarget = z.union([
  MailMoveTo,
  z.object({ folder: z.number().int().positive() }),
]);
export type MailMoveTarget = z.infer<typeof MailMoveTarget>;

/**
 * Where a moved conversation went, by the folder's own name (`Deleted
 * Items`), how many of its messages moved, and whether Ariadne can find
 * them there again to undo the move.
 */
export const MailMoved = z.object({
  folder: z.string(),
  undoable: z.boolean(),
  moved: z.number().int().positive(),
  /** Messages of the conversation the server would not move; they stay listed. */
  left: z.number().int().nonnegative(),
});
export type MailMoved = z.infer<typeof MailMoved>;

export const MailMethods = {
  'mail.status': { params: NoParams, result: MailStatus },
  /**
   * The conversations of the inbox, or of a browsed folder, newest first:
   * what Ariadne keeps, without asking the server (`mail.openFolder` does).
   */
  'mail.list': {
    params: z.union([NoParams, z.object({ folder: MailFolder })]),
    result: z.array(MailConversationSummary),
  },
  /**
   * The conversation a message is in, with the user's replies from Sent.
   * Opening it marks its inbox messages read in Ariadne.
   */
  'mail.conversation': {
    params: z.object({ id: MailMessageId }),
    result: MailConversation,
  },
  /**
   * Messages whose subject, sender or text already fetched (triage's
   * summary, recently opened bodies) has every word typed, at the start
   * of a word. Those matching on subject or sender come first, then newest.
   * With no words, the newest messages. `after` and `before` keep to when
   * messages arrived.
   */
  'mail.search': {
    params: SearchSpan.extend({
      query: z.string().max(500),
      limit: z.number().int().min(1).max(MAX_MAIL_SEARCH_HITS).default(5),
    }),
    result: z.array(MailSearchHit),
  },
  /** Fetches a message's body from the server and marks it seen in Ariadne. */
  'mail.get': {
    params: z.object({ id: MailMessageId }),
    result: MailMessage,
  },
  /** Checks the server for new mail now. */
  'mail.sync': { params: NoParams, result: MailStatus },
  /**
   * Labels the newest unread messages that have no label yet, with the
   * given model. The inbox's `mail.changed` events show each as it lands.
   */
  'mail.triage': {
    params: z.object({ ai: AiChoice }),
    result: MailTriageResult,
  },
  /** Has the model write a reply draft, saves it and returns its text. */
  'mail.writeDraft': {
    params: z.object({ id: MailMessageId, ai: AiChoice }),
    result: z.object({ draft: MailReplyText }),
  },
  /**
   * A reply of `kind` to a message: who it goes to by the message's
   * headers, its subject, and the saved draft's text, if any.
   */
  'mail.reply': {
    params: z.object({ id: MailMessageId, kind: MailReplyKind }),
    result: MailReply,
  },
  /**
   * Saves the user's reply or forward as it stands: its kind, who it goes
   * to and its text. A null draft drops it.
   */
  'mail.saveDraft': {
    params: z.object({
      id: MailMessageId,
      draft: MailReplyText.nullable(),
      head: MailReplyHead,
    }),
    result: z.null(),
  },
  /**
   * Sends the reply or forward through the account's SMTP server, to the
   * given addresses only; a forward carries the message's files along.
   * Only the user's press of Send calls it; nothing in the host sends by
   * itself.
   */
  'mail.send': {
    params: MailReplySend,
    result: MailReply,
  },
  /**
   * Sends a new mail through the account's SMTP server to the given
   * addresses only, Bcc kept out of its headers. Only the user's press of
   * Send calls it.
   */
  'mail.sendNew': {
    params: MailNew,
    result: z.object({ sentAt: z.iso.datetime() }),
  },
  /** Turns a message into a task with its sender and text in the description. */
  'mail.makeTask': {
    params: z.object({ id: MailMessageId }),
    result: z.object({ taskId: z.uuid(), key: z.string() }),
  },
  /**
   * Moves the messages of a message's conversation in its folder (the
   * inbox, or a browsed folder) to the account's archive (made if it has
   * none), its Trash or another folder; the user's own copies stay in
   * Sent. Delete never erases: an account without a Trash is refused.
   */
  'mail.move': {
    params: z.object({ id: MailMessageId, to: MailMoveTarget }),
    result: MailMoved,
  },
  /**
   * Takes a recent move back, by the id the move was asked with: the
   * conversation returns to the inbox as it was listed. Its id in the
   * list, or null until the next check lists it.
   */
  'mail.undoMove': {
    params: z.object({ id: MailMessageId }),
    result: z.object({ id: MailMessageId.nullable() }),
  },
  /** Marks a message's conversation unread in Ariadne and on the server, in its folder. */
  'mail.markUnread': {
    params: z.object({ id: MailMessageId }),
    result: z.null(),
  },
  /**
   * Signs in to a new account and keeps it if that works. Only the app's
   * main process calls this, with the user's password or Microsoft token.
   */
  'mail.connect': { params: MailLogin, result: MailStatus },
  /**
   * Hands the host the account's secret after it starts, and a Microsoft
   * account's fresh access token before the last one runs out (main
   * process only).
   */
  'mail.unlock': {
    params: z.object({ secret: MailSecret }),
    result: MailStatus,
  },
  /** Forgets the account and its messages (main process only). */
  'mail.disconnect': { params: NoParams, result: MailStatus },
} as const;

/** Sent to every client. */
export const MailEvents = [
  /** The account's state or its inbox changed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('mail.changed'),
    data: z.object({ status: MailStatus }),
  }),
] as const;
