import {
  MAX_MAIL_SOURCE_BYTES,
  PAGE_CONTENT_FIELD,
  isMailAddress,
  type MailConversation,
  type MailConversationSummary,
  type MailFolder,
  type MailFolderInfo,
  type MailLogin,
  type MailMessage,
  type MailSearchHit,
  type MailStatus,
  type MailSummary,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { paragraph } from '../page-edit.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import { MailRefused, type MailSession, type OpenMailSession } from './imap.ts';
import { parseBody, type MailThread } from './parse.ts';
import { attachmentList } from './parts.ts';
import {
  unsubscribeShown,
  type UnsubscribeOptions,
} from './unsubscribe-header.ts';
import { searchMail, type MailQuery } from './search.ts';
import type { SendMail } from './smtp.ts';
import { summaryOf } from './rows.ts';
import { MailFolderStore } from './folder-store.ts';
import { MailStore, type StoredMessage } from './store.ts';
import { MailConnection } from './connection.ts';
import { ReadFlags } from './read-flags.ts';
import { syncInbox } from './sync.ts';

/** How often the inbox is checked while the account is unlocked. */
const SYNC_EVERY_MS = 5 * 60_000;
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
  /** Where its List-Unsubscribe header says to unsubscribe, if anywhere. */
  unsubscribe: UnsubscribeOptions | undefined;
}

export interface MailOptions {
  db: WorkspaceDb;
  tasks: TaskStore;
  open: OpenMailSession;
  /** Hears every change to the status or the inbox. */
  changed: (status: MailStatus) => void;
  syncEveryMs?: number;
}

/**
 * The connected mail account. The host keeps its server and the inbox's
 * headers in the workspace, and its secret (the app password, or a
 * Microsoft account's access token) in memory only: the app hands it over
 * at every start and with each fresh token (`unlock`). The reader has
 * its own connection so a stalled flag write never holds up a body.
 */
export class Mail {
  readonly #store: MailStore;
  readonly #folders: MailFolderStore;
  readonly #tasks: TaskStore;
  readonly #open: OpenMailSession;
  readonly #changed: (status: MailStatus) => void;
  readonly #syncEveryMs: number;
  #secret: string | undefined;
  #state: 'syncing' | 'ready' | 'error' = 'syncing';
  #error: string | undefined;
  readonly #main = new MailConnection();
  readonly #reader = new MailConnection();
  readonly #flags: ReadFlags;
  #flushScheduled = false;
  #readChangesWaiting = false;
  #timer: NodeJS.Timeout | undefined;
  /** Bumped when the account changes, so older work drops its answer. */
  #generation = 0;
  #closed = false;
  readonly #bodies = new Map<number, Omit<OpenedMessage, 'row'>>();
  /** A browsed folder being read from the server, and how far it got. */
  #loading: MailStatus['loading'];

  constructor(options: MailOptions) {
    this.#store = new MailStore(options.db);
    this.#flags = new ReadFlags(options.db, this.#store);
    this.#folders = new MailFolderStore(options.db);
    this.#tasks = options.tasks;
    this.#open = options.open;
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
      ...(this.#readChangesWaiting ? { readChangesWaiting: true } : {}),
      syncedAt,
      unread,
      ...(this.#loading ? { loading: this.#loading } : {}),
    };
  }

  list(folder?: MailFolder): MailConversationSummary[] {
    return this.#store.list(folder);
  }

  /** The snoozed conversations of the inbox, the first back first. */
  snoozed(): MailConversationSummary[] {
    return this.#store.snoozed();
  }

  /** When the inbox was last checked on the server; null before the first. */
  syncedAt(): string | null {
    return this.#store.account()?.syncedAt ?? null;
  }

  /**
   * The account's folders as of the last check. The inbox counts unread
   * conversations, as the sidebar does.
   */
  folders(): MailFolderInfo[] {
    const unread = this.#store.unread();
    return this.#folders
      .list()
      .map((folder) =>
        folder.role === 'inbox' ? { ...folder, unread } : folder,
      );
  }

  /** Says how far reading a browsed folder got, or that it is done. */
  loading(progress: MailStatus['loading']): void {
    this.#loading = progress;
    this.#changed(this.status());
  }

  /**
   * Messages of the inbox and every browsed folder matching `asked`, with
   * the text of opened ones: the best one of each conversation, which a
   * hit opens, with the folder it is in.
   */
  search(asked: MailQuery): MailSearchHit[] {
    const keys = this.#store.conversationKeys();
    const names = this.#folders.names();
    return searchMail(this.#store.messages(), asked, {
      text: (id) => this.#bodies.get(id)?.body.text,
      conversationOf: (id) => keys.get(id) ?? id,
      placeOf: (folder) =>
        folder === 'inbox' ? null : (names.get(folder) ?? 'Another folder'),
    });
  }

  /** The subject of the message with this Message-ID, if the inbox keeps it. */
  subjectOf(messageId: string): string | undefined {
    return this.#store.subjectOf(messageId);
  }

  /** Signs in with a new account; keeps it only when that works. */
  connect(login: MailLogin): Promise<MailStatus> {
    const generation = this.#generation;
    return this.#main.serial(async () => {
      const session = await this.#open(login);
      // A disconnect, or the host closing, while signing in wins.
      if (generation !== this.#generation || this.#closed) {
        void session.close().catch(() => undefined);
        throw new RpcError('bad_request', 'The mail account changed.');
      }
      this.#forget();
      this.#store.replaceAccount(login.account);
      this.#secret = login.secret;
      this.#main.session = session;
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
    return this.#main.serial(async () => {
      if (this.#secret === undefined || this.#closed) return this.status();
      await this.#syncNow();
      return this.status();
    });
  }

  /** Fetches a message's body (or takes the one kept) and marks it seen. */
  async get(id: number, peek = false): Promise<Omit<MailMessage, 'reply'>> {
    const { row, body } = await this.open(id);
    if (peek || row.folder === 'sent') return { ...summaryOf(row), ...body };
    this.markMessages([id], true);
    return { ...summaryOf(this.#found(id)), ...body };
  }

  /**
   * The conversation message `id` is in, oldest first, with the user's
   * replies from Sent. Its messages in this folder count as read;
   * their bodies are fetched as the reader opens them.
   */
  conversation(id: number): MailConversation {
    const found = this.#store.conversation(id);
    if (!found)
      throw new RpcError('bad_request', 'That message is no longer there.');
    const { key, home, messages, inFolder, snoozedUntil } = found;
    const newest = inFolder.at(-1);
    if (!newest)
      throw new RpcError(
        'bad_request',
        'That conversation is no longer there.',
      );
    this.markMessages(
      inFolder.map((message) => message.id),
      true,
    );
    return {
      id: key,
      folder: home,
      subject: messages[0]?.subject ?? newest.subject,
      // Read as they were before this opening, so the reader opens the
      // ones the user hasn't seen yet.
      messages: messages.map((message) => ({
        ...summaryOf(message),
        recipients: message.recipients,
        drafted: message.draft !== null,
      })),
      replyTo: newest.id,
      ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
    };
  }

  /** Moves and read marks leave linked copies from Sent alone. */
  messagesInFolder(id: number): StoredMessage[] {
    const rows = this.#store.conversation(id)?.inFolder;
    if (!rows?.length)
      throw new RpcError('bad_request', 'That message is no longer there.');
    return rows;
  }

  markConversation(id: number, seen: boolean): void {
    this.markMessages(
      this.messagesInFolder(id).map((m) => m.id),
      seen,
    );
  }

  /** Commit and notify before trying the network. Undo uses the original IDs. */
  markMessages(ids: readonly number[], seen: boolean): void {
    if (!this.#flags.mark(ids, seen)) return;
    this.notify();
    if (
      !this.canSend() ||
      this.#flushScheduled ||
      (this.#readChangesWaiting && !this.#main.session?.usable) ||
      this.#state === 'error'
    )
      return;
    this.#flushScheduled = true;
    const generation = this.#generation;
    const current = () => generation === this.#generation;
    void this.#main.serial(async () => {
      if (!current()) return;
      this.#flushScheduled = false;
      let sent = false;
      try {
        const session = await this.#sessionNow();
        sent = await this.#flags.send(session, current);
      } catch {
        // The next check reconnects and retries the persisted flags.
      }
      if (!current() || this.#readChangesWaiting === !sent) return;
      this.#readChangesWaiting = !sent;
      this.notify();
    });
  }

  /**
   * A message's body, fetched or kept, without marking it seen: triage
   * reads unread mail and leaves it unread.
   */
  async open(id: number): Promise<OpenedMessage> {
    const kept = this.#bodies.get(id);
    const opened =
      kept ?? (await this.#reader.serial(() => this.#fetch(this.#found(id))));
    const row = this.#found(id);
    this.#bodies.delete(id);
    this.#bodies.set(id, opened);
    while (this.#bodies.size > KEPT_BODIES) {
      const oldest = this.#bodies.keys().next();
      if (!oldest.done) this.#bodies.delete(oldest.value);
    }
    // The body stays cached while another message or window can stop this list.
    const offer = opened.body.unsubscribe;
    const unsubscribedAt = offer && this.#store.unsubscribedAt(offer.key);
    if (offer && unsubscribedAt)
      return {
        ...opened,
        row,
        body: { ...opened.body, unsubscribe: { ...offer, unsubscribedAt } },
      };
    return { row, ...opened };
  }

  /** Invalidates an in-flight unsubscribe when the account changes. */
  get generation(): number {
    return this.#generation;
  }

  /** The account's SMTP server and sign-in, or why mail can't go out. */
  sender(): Pick<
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

  /** Whether mail can go out now: an account with its secret handed over. */
  canSend(): boolean {
    return this.#secret !== undefined && !this.#closed;
  }

  #found(id: number): StoredMessage {
    const row = this.#store.find(id);
    if (!row)
      throw new RpcError('bad_request', 'That message is no longer there.');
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
    return this.#main.serial(async () => {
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
    await Promise.all([this.#main.close(), this.#reader.close()]);
  }

  /** Drops the connection, the timers and kept bodies of the old account. */
  #forget(): void {
    this.#generation += 1;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#bodies.clear();
    this.#state = 'syncing';
    this.#error = undefined;
    this.#main.drop();
    this.#reader.drop();
    this.#readChangesWaiting = false;
    this.#flushScheduled = false;
  }

  #follow(): void {
    clearInterval(this.#timer);
    if (this.#closed) return;
    this.#timer = setInterval(() => void this.sync(), this.#syncEveryMs);
    this.#timer.unref();
  }

  async #sessionNow(connection = this.#main): Promise<MailSession> {
    if (this.#closed) throw new RpcError('bad_request', 'Mail closed.');
    if (connection.session?.usable) return connection.session;
    connection.drop();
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
    connection.session = session;
    return session;
  }

  async #syncNow(): Promise<void> {
    const generation = this.#generation;
    this.#state = 'syncing';
    this.#changed(this.status());
    const current = () => generation === this.#generation;
    try {
      const session = await this.#sessionNow();
      const sent = await this.#flags.send(session, current);
      if (!current()) return;
      this.#readChangesWaiting = !sent;
      await syncInbox({ session, store: this.#store, current });
      // The inbox stands without them: folders that can't be listed keep
      // the list of the last check.
      const listed = await session.folders().catch((error: unknown) => {
        console.warn('[mail] could not list the folders', error);
        return undefined;
      });
      if (generation !== this.#generation) return;
      if (listed) this.#folders.replace(listed);
      this.#state = 'ready';
      this.#error = undefined;
    } catch (error) {
      if (generation !== this.#generation) return;
      console.warn('[mail] could not check the mail', error);
      this.#main.drop();
      // Retrying a refused password every few minutes can get the account
      // locked: wait for the user to connect again, or for a fresh token.
      if (error instanceof MailRefused) clearInterval(this.#timer);
      this.#state = 'error';
      this.#error =
        error instanceof RpcError
          ? error.message
          : 'Ariadne could not check the mail.';
    }
    this.#changed(this.status());
  }

  async #fetch(row: StoredMessage): Promise<Omit<OpenedMessage, 'row'>> {
    const session = await this.#sessionNow(this.#reader);
    const at = this.#store.where(row);
    // One byte more than the cap tells a message that fits from one cut short.
    const fetched = at && (await session.source(at, MAX_MAIL_SOURCE_BYTES + 1));
    if (!fetched)
      throw new RpcError(
        'bad_request',
        row.folder === 'sent'
          ? 'That message is no longer in the Sent folder.'
          : row.folder === 'inbox'
            ? 'That message is no longer there.'
            : `That message is no longer in ${at?.box ?? 'that folder'}. Open the folder again to see what it holds now.`,
      );
    const { source, structure } = fetched;
    // The files come from the message's structure, so a message too large
    // to read in full still lists every one.
    const attachments = await attachmentList(session, at, structure);
    const truncated = source.length > MAX_MAIL_SOURCE_BYTES;
    const { thread, unsubscribe, ...body } = await parseBody(
      source.subarray(0, MAX_MAIL_SOURCE_BYTES),
    );
    const shown = row.folder === 'sent' ? null : unsubscribeShown(unsubscribe);
    const key = unsubscribe?.listId
      ? 'list:' + unsubscribe.listId
      : isMailAddress(row.from.address)
        ? 'from:' + row.from.address.toLowerCase()
        : 'message:' + row.id;
    return {
      body: {
        ...body,
        attachments,
        truncated,
        unsubscribe: shown && { ...shown, key },
      },
      thread,
      unsubscribe,
    };
  }
}
