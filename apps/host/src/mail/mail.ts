import {
  MAX_MAIL_SOURCE_BYTES,
  PAGE_CONTENT_FIELD,
  isMailAddress,
  type MailConversation,
  type MailConversationSummary,
  type MailLogin,
  type MailMessage,
  type MailNew,
  type MailReply,
  type MailSearchHit,
  type MailStatus,
  type MailSummary,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { paragraph } from '../page-edit.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import { MailRefused, type MailSession, type OpenMailSession } from './imap.ts';
import { replySubject, replyText } from './assist.ts';
import { parseBody, type MailThread } from './parse.ts';
import { attachmentList } from './parts.ts';
import { searchMail, type MailQuery } from './search.ts';
import type { SendMail } from './smtp.ts';
import { summaryOf } from './rows.ts';
import { MailStore, type StoredMessage } from './store.ts';
import { syncInbox } from './sync.ts';

/** Each address once, as first spelled: case doesn't make another one. */
function onceEach(addresses: readonly string[]): string[] {
  const seen = new Set<string>();
  return addresses.filter((address) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** How often the inbox is checked while the account is unlocked. */
export const SYNC_EVERY_MS = 5 * 60_000;
/** How long an unused connection stays open, so opening a few messages is quick. */
const IDLE_CLOSE_MS = 60_000;
/** Opened messages kept in memory, so the reader and its frame fetch once. */
const KEPT_BODIES = 20;
/** Most of a message's text a task made from it holds. */
const TASK_TEXT_CHARS = 4_000;
const TASK_TEXT_PARAGRAPHS = 40;

/** A fetched message without what changes after (seen, triage, reply). */
type FetchedBody = Omit<MailMessage, keyof MailSummary | 'reply'>;

/** A message's body as kept after a fetch, with what a reply needs. */
export interface OpenedMessage {
  row: StoredMessage;
  body: FetchedBody;
  thread: MailThread;
}

export interface MailOptions {
  db: WorkspaceDb;
  tasks: TaskStore;
  open: OpenMailSession;
  send: SendMail;
  /** Hears every change to the status or the inbox. */
  changed: (status: MailStatus) => void;
  syncEveryMs?: number;
}

/**
 * The connected mail account. The host keeps its server and the inbox's
 * headers in the workspace, and its secret (the app password, or a
 * Microsoft account's access token) in memory only: the app hands it over
 * at every start and with each fresh token (`unlock`). One IMAP command
 * runs at a time.
 */
export class Mail {
  readonly #store: MailStore;
  readonly #tasks: TaskStore;
  readonly #open: OpenMailSession;
  readonly #send: SendMail;
  readonly #changed: (status: MailStatus) => void;
  readonly #syncEveryMs: number;
  #secret: string | undefined;
  #state: 'syncing' | 'ready' | 'error' = 'syncing';
  #error: string | undefined;
  #session: MailSession | undefined;
  #idle: NodeJS.Timeout | undefined;
  #timer: NodeJS.Timeout | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  /** Bumped when the account changes, so older work drops its answer. */
  #generation = 0;
  #closed = false;
  readonly #bodies = new Map<number, Omit<OpenedMessage, 'row'>>();
  /** Messages whose reply is going out, so a second press sends nothing. */
  readonly #sending = new Set<number>();
  /** A new mail is going out, so a second press sends nothing. */
  #sendingNew = false;
  /**
   * UIDs opened while a check runs; undefined between checks. Marking
   * unread waits for the check, so only opening needs this.
   */
  #touched: Set<number> | undefined;

  constructor(options: MailOptions) {
    this.#store = new MailStore(options.db);
    this.#tasks = options.tasks;
    this.#open = options.open;
    this.#send = options.send;
    this.#changed = options.changed;
    this.#syncEveryMs = options.syncEveryMs ?? SYNC_EVERY_MS;
  }

  status(): MailStatus {
    const stored = this.#store.account();
    if (!stored)
      return { account: null, state: 'none', syncedAt: null, unread: 0 };
    const { host, port, user, smtp, signIn, syncedAt } = stored;
    const account = { host, port, user, smtp, signIn };
    const unread = this.#store.unread();
    if (this.#secret === undefined)
      return { account, state: 'locked', syncedAt, unread };
    return {
      account,
      state: this.#state,
      ...(this.#error ? { error: this.#error } : {}),
      syncedAt,
      unread,
    };
  }

  list(): MailConversationSummary[] {
    return this.#store.list();
  }

  /**
   * Inbox messages matching `asked`, with the text of opened ones: the
   * best one of each conversation, which a hit opens.
   */
  search(asked: MailQuery): MailSearchHit[] {
    const keys = this.#store.conversationKeys();
    return searchMail(this.#store.messages(), asked, {
      text: (id) => this.#bodies.get(id)?.body.text,
      conversationOf: (id) => keys.get(id) ?? id,
    });
  }

  /** The subject of the message with this Message-ID, if the inbox keeps it. */
  subjectOf(messageId: string): string | undefined {
    return this.#store.subjectOf(messageId);
  }

  /** Signs in with a new account; keeps it only when that works. */
  connect(login: MailLogin): Promise<MailStatus> {
    const generation = this.#generation;
    return this.#serial(async () => {
      const session = await this.#open(login);
      // A disconnect, or the host closing, while signing in wins.
      if (generation !== this.#generation || this.#closed) {
        void session.close().catch(() => undefined);
        throw new RpcError('bad_request', 'The mail account changed.');
      }
      this.#forget();
      this.#store.replaceAccount(login.account);
      this.#secret = login.secret;
      this.#session = session;
      await this.#syncNow();
      this.#follow();
      return this.status();
    });
  }

  /**
   * Takes the account's secret from the app and checks for new mail. A
   * Microsoft account's fresh access token only replaces the old one: open
   * connections stay signed in, and a sync the old token failed runs again.
   */
  unlock(secret: string): MailStatus {
    const account = this.#store.account();
    if (!account)
      throw new RpcError('bad_request', 'No mail account is connected.');
    if (this.#secret === secret || this.#closed) return this.status();
    const refreshed =
      account.signIn === 'microsoft' && this.#secret !== undefined;
    if (refreshed && this.#state !== 'error') {
      this.#secret = secret;
      return this.status();
    }
    this.#forget();
    this.#secret = secret;
    this.#follow();
    void this.sync();
    return this.status();
  }

  /** Forgets the account, its messages and its secret. */
  disconnect(): MailStatus {
    this.#forget();
    this.#secret = undefined;
    this.#store.clear();
    const status = this.status();
    this.#changed(status);
    return status;
  }

  /** Checks the inbox now. Problems end up in the status, not thrown. */
  sync(): Promise<MailStatus> {
    return this.#serial(async () => {
      if (this.#secret === undefined || this.#closed) return this.status();
      await this.#syncNow();
      return this.status();
    });
  }

  /** Fetches a message's body (or takes the one kept) and marks it seen. */
  async get(id: number): Promise<MailMessage> {
    const { row, body } = await this.open(id);
    this.#markRead([row]);
    if (!row.seen) this.#changed(this.status());
    return { ...summaryOf(row), ...body, seen: true, reply: this.reply(id) };
  }

  /**
   * The conversation message `id` is in, oldest first, with the user's
   * replies from Sent. Its inbox messages count as read from now on, as
   * in every mail app; their bodies are fetched as the reader opens them.
   */
  conversation(id: number): MailConversation {
    const found = this.#store.conversation(id);
    if (!found)
      throw new RpcError(
        'bad_request',
        'That message is no longer in the inbox.',
      );
    const { key, messages } = found;
    const inbox = messages.filter((message) => message.folder === 'inbox');
    const newest = inbox.at(-1);
    if (!newest)
      throw new RpcError(
        'bad_request',
        'That conversation is no longer in the inbox.',
      );
    const unread = inbox.filter((message) => !message.seen);
    if (unread.length > 0) {
      this.#markRead(unread);
      this.#changed(this.status());
    }
    return {
      id: key,
      subject: messages[0]?.subject ?? newest.subject,
      // Read as they were before this opening, so the reader opens the
      // ones the user hasn't seen yet.
      messages: messages.map((message) => ({
        ...summaryOf(message),
        recipients: message.recipients,
      })),
      replyTo: newest.id,
    };
  }

  /** Marks inbox messages read here; a check running now keeps that. */
  #markRead(rows: readonly StoredMessage[]): void {
    for (const row of rows) {
      if (row.folder !== 'inbox') continue;
      // Opened while a check runs: the check must not mark it unread.
      this.#touched?.add(row.uid);
      this.#store.markSeen(row.id);
    }
  }

  /**
   * A message's body, fetched or kept, without marking it seen: triage
   * reads unread mail and leaves it unread.
   */
  async open(id: number): Promise<OpenedMessage> {
    const row = this.#found(id);
    const kept = this.#bodies.get(id);
    const opened = kept ?? (await this.#serial(() => this.#fetch(row)));
    this.#bodies.delete(id);
    this.#bodies.set(id, opened);
    while (this.#bodies.size > KEPT_BODIES) {
      const oldest = this.#bodies.keys().next();
      if (!oldest.done) this.#bodies.delete(oldest.value);
    }
    return { row: this.#found(id), ...opened };
  }

  /** The reply to a message as it stands: who it goes to and its draft. */
  reply(id: number): MailReply {
    const row = this.#found(id);
    const thread = this.#bodies.get(id)?.thread;
    return {
      to: thread?.replyTo ?? row.from,
      subject: replySubject(row.subject),
      draft: row.draft,
      sentAt: row.repliedAt,
    };
  }

  /** Keeps the user's draft, or drops it for null. */
  saveDraft(id: number, draft: string | null): MailReply {
    this.#found(id);
    this.#store.setDraft(id, draft?.trim() ? draft : null);
    return this.reply(id);
  }

  /**
   * Sends `text` as the reply, through the account's SMTP server, to the
   * address the message's headers name. Only the user's press calls this.
   */
  async send(id: number, text: string): Promise<MailReply> {
    if (this.#sending.has(id))
      throw new RpcError('bad_request', 'That reply is already being sent.');
    this.#sending.add(id);
    try {
      return await this.#sendNow(id, text);
    } finally {
      this.#sending.delete(id);
    }
  }

  async #sendNow(id: number, text: string): Promise<MailReply> {
    const account = this.#sender();
    // Keep what the user wrote even if sending fails.
    this.#store.setDraft(id, text);
    const { row, body, thread } = await this.open(id);
    const reply = this.reply(id);
    await this.#send({
      ...account,
      mail: {
        from: account.user,
        to: [reply.to],
        subject: reply.subject,
        text: replyText(text, { ...row, text: body.text }),
        inReplyTo: thread.messageId,
        references: [
          ...thread.references,
          ...(thread.messageId ? [thread.messageId] : []),
        ],
      },
    });
    this.#store.markReplied(id, new Date().toISOString());
    this.#changed(this.status());
    return this.reply(id);
  }

  /**
   * Sends a new mail to the given addresses and nobody else, through the
   * account's SMTP server. Only the user's press calls this, and a second
   * press while one is on its way sends nothing.
   */
  async sendNew({ to, subject, text }: MailNew): Promise<{ sentAt: string }> {
    const account = this.#sender();
    if (this.#sendingNew)
      throw new RpcError('bad_request', 'That mail is already being sent.');
    this.#sendingNew = true;
    try {
      await this.#send({
        ...account,
        mail: {
          from: account.user,
          to: onceEach(to).map((address) => ({ name: '', address })),
          // One line: a header can't hold a line break.
          subject: subject.replace(/[\r\n]+/g, ' ').trim(),
          text,
          inReplyTo: undefined,
          references: [],
        },
      });
    } finally {
      this.#sendingNew = false;
    }
    return { sentAt: new Date().toISOString() };
  }

  /** The account's SMTP server and sign-in, or why mail can't go out. */
  #sender(): Pick<
    Parameters<SendMail>[0],
    'server' | 'user' | 'secret' | 'signIn'
  > {
    const account = this.#store.account();
    if (!account || this.#secret === undefined)
      throw new RpcError('bad_request', 'No mail account is connected.');
    if (!account.smtp)
      throw new RpcError(
        'bad_request',
        'Add the SMTP server first: press Connect again above the inbox.',
      );
    if (!isMailAddress(account.user))
      throw new RpcError(
        'bad_request',
        'Mail goes out from your user name, which must be a mail address.',
      );
    return {
      server: account.smtp,
      user: account.user,
      secret: this.#secret,
      signIn: account.signIn,
    };
  }

  #found(id: number): StoredMessage {
    const row = this.#store.find(id);
    if (!row)
      throw new RpcError(
        'bad_request',
        'That message is no longer in the inbox.',
      );
    return row;
  }

  /** Turns a message into a task: its subject, sender and the start of its text. */
  async makeTask(id: number): Promise<{ taskId: string; key: string }> {
    const message = await this.get(id);
    const title = message.subject.slice(0, 500) || '(no subject)';
    const task = this.#tasks.add(title);
    const from = message.from.name
      ? `${message.from.name} <${message.from.address}>`
      : message.from.address;
    const lines = message.text
      .slice(0, TASK_TEXT_CHARS)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, TASK_TEXT_PARAGRAPHS);
    const blocks = [
      paragraph(`Mail from ${from}, ${message.date.slice(0, 10)}`),
      ...lines.map(paragraph),
    ];
    this.#tasks.writeDescription(task.id, (doc) =>
      doc.getXmlFragment(PAGE_CONTENT_FIELD).insert(0, blocks),
    );
    return { taskId: task.id, key: task.key };
  }

  /**
   * Runs `work` on the signed-in connection, after any IMAP work already
   * waiting. `current` says whether the account is still the one `work`
   * started with, so it never writes into another account's list.
   */
  act<T>(
    work: (session: MailSession, current: () => boolean) => Promise<T>,
  ): Promise<T> {
    const generation = this.#generation;
    const current = () => generation === this.#generation && !this.#closed;
    return this.#serial(async () => {
      if (!current())
        throw new RpcError('bad_request', 'The mail account changed.');
      return work(await this.#sessionNow(), current);
    });
  }

  /** Tells every window the inbox changed. */
  notify(): void {
    this.#changed(this.status());
  }

  /** Stops checking and closes the connection before the host stops. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#forget();
    await this.#queue;
  }

  /** Drops the connection, the timers and kept bodies of the old account. */
  #forget(): void {
    this.#generation += 1;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#bodies.clear();
    this.#state = 'syncing';
    this.#error = undefined;
    this.#dropSession();
  }

  #follow(): void {
    clearInterval(this.#timer);
    if (this.#closed) return;
    this.#timer = setInterval(() => void this.sync(), this.#syncEveryMs);
    this.#timer.unref();
  }

  #dropSession(): void {
    clearTimeout(this.#idle);
    const session = this.#session;
    this.#session = undefined;
    // Logging out is a courtesy to the server; a failure changes nothing.
    if (session) void session.close().catch(() => undefined);
  }

  /** Runs IMAP work one at a time, and closes the connection once idle. */
  #serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(() => {
      clearTimeout(this.#idle);
      return work();
    });
    this.#queue = run
      .catch(() => undefined)
      .then(() => {
        clearTimeout(this.#idle);
        this.#idle = setTimeout(() => this.#dropSession(), IDLE_CLOSE_MS);
        this.#idle.unref();
      });
    return run;
  }

  async #sessionNow(): Promise<MailSession> {
    if (this.#session?.usable) return this.#session;
    this.#dropSession();
    const account = this.#store.account();
    if (!account || this.#secret === undefined)
      throw new RpcError('bad_request', 'No mail account is connected.');
    const { host, port, user, smtp, signIn } = account;
    const generation = this.#generation;
    const session = await this.#open({
      account: { host, port, user, smtp, signIn },
      secret: this.#secret,
    });
    if (generation !== this.#generation) {
      void session.close().catch(() => undefined);
      throw new RpcError('bad_request', 'The mail account changed.');
    }
    this.#session = session;
    return session;
  }

  async #syncNow(): Promise<void> {
    const generation = this.#generation;
    this.#state = 'syncing';
    this.#changed(this.status());
    // Messages opened during the check keep the read state they got here.
    this.#touched = new Set();
    try {
      await syncInbox({
        session: await this.#sessionNow(),
        store: this.#store,
        current: () => generation === this.#generation,
        touched: this.#touched,
      });
      if (generation !== this.#generation) return;
      this.#state = 'ready';
      this.#error = undefined;
    } catch (error) {
      if (generation !== this.#generation) return;
      console.warn('[mail] could not check the mail', error);
      this.#dropSession();
      // Retrying a refused password every few minutes can get the account
      // locked: wait for the user to connect again, or for a fresh token.
      if (error instanceof MailRefused) clearInterval(this.#timer);
      this.#state = 'error';
      this.#error =
        error instanceof RpcError
          ? error.message
          : 'Ariadne could not check the mail.';
    } finally {
      this.#touched = undefined;
    }
    this.#changed(this.status());
  }

  async #fetch(row: StoredMessage): Promise<Omit<OpenedMessage, 'row'>> {
    const session = await this.#sessionNow();
    const at = this.#store.where(row);
    // One byte more than the cap tells a message that fits from one cut short.
    const fetched = at && (await session.source(at, MAX_MAIL_SOURCE_BYTES + 1));
    if (!fetched)
      throw new RpcError(
        'bad_request',
        row.folder === 'sent'
          ? 'That message is no longer in the Sent folder.'
          : 'That message is no longer in the inbox.',
      );
    const { source, structure } = fetched;
    // The files come from the message's structure, so a message too large
    // to read in full still lists every one.
    const attachments = await attachmentList(session, at, structure);
    const truncated = source.length > MAX_MAIL_SOURCE_BYTES;
    const { thread, ...body } = await parseBody(
      source.subarray(0, MAX_MAIL_SOURCE_BYTES),
    );
    return { body: { ...body, attachments, truncated }, thread };
  }
}
