import { parseMailRecipient } from '@ariadne/contracts';
import type {
  MailNew,
  MailReply,
  MailReplyHead,
  MailReplyKind,
  MailReplySend,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import {
  forwardSubject,
  forwardText,
  replySubject,
  replyText,
} from './assist.ts';
import type { MailDrafts } from './drafts.ts';
import type { Mail, OpenedMessage } from './mail.ts';
import { onceEach, recipientField, replyRecipients } from './recipients.ts';
import type { OutgoingFile, SendMail } from './smtp.ts';
import { MailStore, type StoredMessage } from './store.ts';

/** Fetches every file a message carries, for a forward. */
export type ForwardFiles = (id: number) => Promise<OutgoingFile[]>;

export interface MailOutboxOptions {
  db: WorkspaceDb;
  mail: Mail;
  send: SendMail;
  files: ForwardFiles;
  /** Kept new mail; a sent one's draft goes. */
  drafts?: Pick<MailDrafts, 'delete'>;
}

/** To, Cc and Bcc with each address once, the first field it is in winning. */
function recipientsOf({ to, cc, bcc }: Pick<MailNew, 'to' | 'cc' | 'bcc'>) {
  const taken = new Set<string>();
  const once = (addresses: readonly string[]) =>
    onceEach(
      addresses.map((entry) => {
        const recipient = parseMailRecipient(entry);
        if (!recipient)
          throw new RpcError(
            'bad_request',
            'Check the mail address before sending.',
          );
        return recipient;
      }),
      taken,
    );
  return { to: once(to), cc: once(cc), bcc: once(bcc) };
}

/** One line: a header can't hold a line break. */
export const oneLineSubject = (subject: string) =>
  subject.replace(/[\r\n]+/g, ' ').trim();

/**
 * What goes out: replies, replies to all and forwards of messages in the
 * inbox or Sent, and new mail. Drafts are kept with the message they
 * answer, with their kind and fields, until they go out. Nothing is sent
 * but by the user's press, to the addresses they gave, and a second press
 * while one is on its way sends nothing.
 */
export class MailOutbox {
  readonly #store: MailStore;
  readonly #mail: Mail;
  readonly #send: SendMail;
  readonly #files: ForwardFiles;
  readonly #drafts: Pick<MailDrafts, 'delete'> | undefined;
  /** Messages whose reply or forward is going out. */
  readonly #sending = new Set<number>();
  /** A new mail is going out. */
  #sendingNew = false;

  constructor(options: MailOutboxOptions) {
    this.#store = new MailStore(options.db);
    this.#mail = options.mail;
    this.#send = options.send;
    this.#files = options.files;
    this.#drafts = options.drafts;
  }

  /**
   * The reply to a message as it stands: the saved draft with its kind and
   * fields, else a plain reply to the sender.
   */
  async current(id: number): Promise<MailReply> {
    const opened = await this.#mail.open(id);
    const head = opened.row.draftHead ?? this.#defaults('reply', opened);
    return this.#reply(opened.row, head, opened);
  }

  /** A reply of `kind`, its fields from the message's headers, keeping the saved text. */
  async reply(id: number, kind: MailReplyKind): Promise<MailReply> {
    const opened = await this.#mail.open(id);
    return this.#reply(opened.row, this.#defaults(kind, opened), opened);
  }

  /** Keeps the user's draft with its kind and fields, or drops it for null. */
  saveDraft(id: number, draft: string | null, head: MailReplyHead): void {
    if (!this.#store.find(id))
      throw new RpcError('bad_request', 'That message is no longer there.');
    this.#store.setDraft(id, draft, head);
  }

  /**
   * Sends the reply or forward through the account's SMTP server, to the
   * addresses given and nobody else. A forward carries the message's files.
   * `keepDraft` false sends without keeping the text as the message's
   * draft first, and leaves a draft written since alone, for scheduled
   * mail, which keeps its own copy. `sent` hears the moment the SMTP
   * server took it, before anything after that can fail.
   */
  async send(
    asked: MailReplySend,
    { keepDraft = true, sent }: { keepDraft?: boolean; sent?: () => void } = {},
  ): Promise<MailReply> {
    const { id } = asked;
    if (this.#sending.has(id))
      throw new RpcError('bad_request', 'That reply is already being sent.');
    this.#sending.add(id);
    try {
      return await this.#sendNow(asked, keepDraft, sent);
    } finally {
      this.#sending.delete(id);
    }
  }

  async #sendNow(
    { id, kind, text, ...fields }: MailReplySend,
    keepDraft: boolean,
    sent: (() => void) | undefined,
  ) {
    const account = this.#mail.sender();
    // Keep what the user wrote even if sending fails.
    if (keepDraft)
      this.#store.setDraft(id, text, {
        kind,
        to: fields.to.join(', '),
        cc: fields.cc.join(', '),
        bcc: fields.bcc.join(', '),
      });
    const opened = await this.#mail.open(id);
    const { row, body, thread } = opened;
    const forward = kind === 'forward';
    const files = forward ? await this.#files(id) : [];
    const original = { ...row, ...body };
    await this.#send({
      ...account,
      mail: {
        from: account.user,
        ...recipientsOf(fields),
        subject: forward
          ? forwardSubject(row.subject)
          : replySubject(row.subject),
        text: forward ? forwardText(text, original) : replyText(text, original),
        files,
        inReplyTo: forward ? undefined : thread.messageId,
        references: forward
          ? []
          : [
              ...thread.references,
              ...(thread.messageId ? [thread.messageId] : []),
            ],
      },
    });
    sent?.();
    const at = new Date().toISOString();
    if (forward) this.#store.markForwarded(id, at, keepDraft);
    else this.#store.markReplied(id, at, keepDraft);
    this.#mail.notify();
    return this.current(id);
  }

  /**
   * Sends a new mail to the given addresses and nobody else, through the
   * account's SMTP server, and drops the draft it was written in.
   * `scheduled` mail is sent beside the new mail box's, never refused as
   * busy: its schedule makes sure it goes once.
   */
  async sendNew(
    { subject, text, draftId, ...fields }: MailNew,
    { scheduled = false }: { scheduled?: boolean } = {},
  ) {
    const account = this.#mail.sender();
    if (this.#sendingNew && !scheduled)
      throw new RpcError('bad_request', 'That mail is already being sent.');
    if (!scheduled) this.#sendingNew = true;
    try {
      await this.#send({
        ...account,
        mail: {
          from: account.user,
          ...recipientsOf(fields),
          subject: oneLineSubject(subject),
          text,
          files: [],
          inReplyTo: undefined,
          references: [],
        },
      });
    } finally {
      if (!scheduled) this.#sendingNew = false;
    }
    if (draftId !== undefined) this.#drafts?.delete(draftId);
    return { sentAt: new Date().toISOString() };
  }

  /** The fields a reply of `kind` starts with, from the message's headers. */
  #defaults(kind: MailReplyKind, opened: OpenedMessage): MailReplyHead {
    const { to, cc } = replyRecipients({
      kind,
      message: {
        folder: opened.row.folder,
        from: opened.row.from,
        thread: opened.thread,
        me: this.#mail.status().account?.user ?? '',
      },
    });
    return { kind, to: recipientField(to), cc: recipientField(cc), bcc: '' };
  }

  #reply(
    row: StoredMessage,
    head: MailReplyHead,
    { thread }: OpenedMessage,
  ): MailReply {
    const asked = thread.replyTo;
    return {
      ...head,
      subject:
        head.kind === 'forward'
          ? forwardSubject(row.subject)
          : replySubject(row.subject),
      draft: row.draft,
      replyTo:
        asked && asked.address.toLowerCase() !== row.from.address.toLowerCase()
          ? asked
          : null,
      repliedAt: row.repliedAt,
      forwardedAt: row.forwardedAt,
    };
  }
}
