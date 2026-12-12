import type {
  MailConversationSummary,
  MailDraft,
  MailDraftFields,
  MailMoved,
  MailMoveTarget,
  MailFolder,
  MailFolderInfo,
  MailReplyHead,
  MailReplyKind,
  MailScheduled,
  MailSearchHit,
  MailUnsubscribed,
  MailUnsubscribeOffer,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import type { MailDrafts } from './drafts.ts';
import type { MailFolderBrowser } from './folders.ts';
import type { Mail } from './mail.ts';
import type { MailMoves } from './moves.ts';
import type { MailOutbox } from './outbox.ts';
import type { MailSchedule } from './scheduled.ts';
import type { MailQuery } from './search.ts';
import type { MailSnoozes } from './snoozes.ts';
import { MailStore, type StoredMessage } from './store.ts';
import type { MailUnsubscriber } from './unsubscribe.ts';

/** Most messages of one conversation whose text an agent gets, the newest. */
export const MAX_READ_MESSAGES = 10;
/** Most characters of one message's text an agent gets. */
export const MAX_READ_TEXT = 6_000;

/** One message of a conversation as an agent reads it. */
export interface ReadMessage {
  message: StoredMessage;
  /** Its text, cut to `MAX_READ_TEXT`; undefined when left out or not fetched. */
  text: string | undefined;
  /** Why its text is missing, when it could not be fetched. */
  problem?: string;
  /** The text was longer and was cut. */
  cut: boolean;
}

/** A conversation as an agent reads it, without marking anything read. */
export interface ReadConversation {
  id: number;
  subject: string;
  messages: ReadMessage[];
  /** Messages before the first shown, whose text was left out. */
  earlier: number;
  /** The message a reply answers, and its saved draft, if any. */
  replyTo: StoredMessage;
}

/** What a reply draft was before an agent wrote one, so undo puts it back. */
export interface DraftBefore {
  id: number;
  draft: string | null;
  head: MailReplyHead | null;
}

/** A reply draft an agent asked for. */
export interface ReplyDraftAsk {
  id: number;
  text: string;
  kind: MailReplyKind;
  /** Who it goes to; the message's own people when left out. */
  to?: readonly string[] | undefined;
  cc?: readonly string[] | undefined;
  bcc?: readonly string[] | undefined;
  /** Writes over a draft the conversation already has. */
  replace?: boolean | undefined;
  /** Who writes it, which the reply box shows until the user saves it. */
  writtenBy: string;
}

const GONE = 'That conversation is no longer there.';

/**
 * Mail as agents and the assistant work it: they read and search the
 * inbox, archive, delete and mark unread like the Mail view, and write
 * replies and new mail as drafts. Nothing here sends: a draft goes out
 * only when the user presses Send in the Mail view. Reading never marks
 * mail read; that is the user's own reading.
 */
export class MailAgent {
  readonly #mail: Mail;
  readonly #store: MailStore;
  readonly #moves: Pick<MailMoves, 'move' | 'undo' | 'markUnread'>;
  readonly #outbox: Pick<MailOutbox, 'reply'>;
  readonly #drafts: MailDrafts;
  readonly #folders: Pick<MailFolderBrowser, 'open'> | undefined;
  readonly #snoozes: Pick<MailSnoozes, 'snooze' | 'unsnooze'> | undefined;
  readonly #schedule: Pick<MailSchedule, 'list'> | undefined;
  readonly #unsubscriber:
    Pick<MailUnsubscriber, 'options' | 'unsubscribe'> | undefined;

  constructor(options: {
    db: WorkspaceDb;
    mail: Mail;
    moves: Pick<MailMoves, 'move' | 'undo' | 'markUnread'>;
    outbox: Pick<MailOutbox, 'reply'>;
    drafts: MailDrafts;
    /** Reads a browsed folder from the server before it is listed. */
    folders?: Pick<MailFolderBrowser, 'open'>;
    /** Snoozing, as the Mail view's Snooze does. */
    snoozes?: Pick<MailSnoozes, 'snooze' | 'unsnooze'>;
    /** The scheduled mail, which agents read but never send. */
    schedule?: Pick<MailSchedule, 'list'>;
    /** Unsubscribing, as the Mail view's Unsubscribe does. */
    unsubscriber?: Pick<MailUnsubscriber, 'options' | 'unsubscribe'>;
  }) {
    this.#unsubscriber = options.unsubscriber;
    this.#snoozes = options.snoozes;
    this.#schedule = options.schedule;
    this.#folders = options.folders;
    this.#mail = options.mail;
    this.#store = new MailStore(options.db);
    this.#moves = options.moves;
    this.#outbox = options.outbox;
    this.#drafts = options.drafts;
  }

  /** Why mail can't be worked now, or undefined when it can. */
  unavailable(): string | undefined {
    const { account, state } = this.#mail.status();
    if (!account)
      return 'No mail account is connected. The user connects one in the Mail view.';
    if (state === 'locked')
      return 'The mail account is locked until the Ariadne app is open.';
    return undefined;
  }

  /** The conversations of the inbox or a browsed folder, newest first. */
  list(folder?: MailFolder): MailConversationSummary[] {
    return this.#mail.list(folder);
  }

  /** The snoozed conversations, the first back first. */
  snoozed(): MailConversationSummary[] {
    return this.#mail.snoozed();
  }

  /** The mail scheduled to go out, the first first. */
  scheduled(): MailScheduled[] {
    return this.#schedule?.list() ?? [];
  }

  /** Snoozes a conversation of the inbox until `until`, as Snooze does. */
  snooze(id: number, until: string): { until: string } {
    if (!this.#snoozes)
      throw new RpcError('bad_request', 'Snoozing is not available here.');
    const snoozed = this.#snoozes.snooze(id, until);
    this.#mail.notify();
    return snoozed;
  }

  /** When the conversation `id` is in comes back, while it is snoozed. */
  snoozedUntil(id: number): string | undefined {
    return this.#store.conversation(id)?.snoozedUntil;
  }

  /**
   * Puts back a snooze as it was before a change: until `before` while
   * that is still ahead, else not snoozed.
   */
  restoreSnooze(id: number, before: string | null): void {
    if (before !== null && Date.parse(before) > Date.now())
      this.snooze(id, before);
    else this.unsnooze(id);
  }

  /** Puts a snoozed conversation back in the inbox now. */
  unsnooze(id: number): void {
    if (!this.#snoozes)
      throw new RpcError('bad_request', 'Snoozing is not available here.');
    this.#snoozes.unsnooze(id);
    this.#mail.notify();
  }

  /** The account's folders, as the Mail view lists them. */
  folders(): MailFolderInfo[] {
    return this.#mail.folders();
  }

  /**
   * The folder an agent names, by its path or its own name in any case,
   * or why there is none.
   */
  folderNamed(name: string): MailFolderInfo {
    const wanted = name.trim().toLowerCase();
    const folders = this.folders().filter((folder) => folder.selectable);
    const found =
      folders.find((folder) => folder.path.toLowerCase() === wanted) ??
      folders.find((folder) => folder.name.toLowerCase() === wanted);
    if (!found)
      throw new RpcError(
        'bad_request',
        `There is no folder called “${name.slice(0, 100)}”. list_mail_folders lists them.`,
      );
    return found;
  }

  /**
   * The conversations of the folder `name`, read from the server first,
   * as opening it in the Mail view does.
   */
  async listIn(name: string): Promise<MailConversationSummary[]> {
    const folder = this.folderNamed(name);
    if (folder.role !== 'inbox') await this.#folders?.open(folder.id);
    return this.list(folder.key);
  }

  search(asked: MailQuery): MailSearchHit[] {
    return this.#mail.search(asked);
  }

  /**
   * The conversation message `id` is in, with the text of its newest
   * messages fetched from the server. Marks nothing read.
   */
  async read(id: number): Promise<ReadConversation> {
    const found = this.#store.conversation(id);
    const replyTo = found?.messages
      .filter((m) => m.folder === found.home)
      .at(-1);
    if (!found || !replyTo) throw new RpcError('bad_request', GONE);
    const shown = found.messages.slice(-MAX_READ_MESSAGES);
    const messages: ReadMessage[] = [];
    // One at a time: the account has one connection.
    for (const message of shown) messages.push(await this.#text(message));
    return {
      id: found.key,
      subject: found.messages[0]?.subject ?? replyTo.subject,
      messages,
      earlier: found.messages.length - shown.length,
      replyTo: this.#store.find(replyTo.id) ?? replyTo,
    };
  }

  /** Archives or deletes a conversation, as the Mail view's buttons do. */
  move(id: number, to: MailMoveTarget): Promise<MailMoved> {
    return this.#moves.move(id, to);
  }

  /** Takes a move back, for the assistant's Undo. */
  async undoMove(id: number): Promise<void> {
    await this.#moves.undo(id);
  }

  /** How a conversation's mail offers to unsubscribe, or null. */
  unsubscribeOptions(id: number): Promise<MailUnsubscribeOffer | null> {
    return this.#unsubscribing().options(id);
  }

  /** Unsubscribes by a conversation's header, as Unsubscribe does. */
  unsubscribe(id: number): Promise<MailUnsubscribed> {
    return this.#unsubscribing().unsubscribe(id);
  }

  #unsubscribing(): Pick<MailUnsubscriber, 'options' | 'unsubscribe'> {
    if (!this.#unsubscriber)
      throw new RpcError('bad_request', 'Unsubscribing is not available here.');
    return this.#unsubscriber;
  }

  /** Marks a conversation's inbox messages unread here and on the server. */
  markUnread(id: number): Promise<void> {
    return this.#moves.markUnread(id);
  }

  /** The conversation `id` is in: its id in the list and subject. */
  conversationOf(id: number): { id: number; subject: string } | undefined {
    const found = this.#store.conversation(id);
    const first = found?.messages[0];
    return found && first && { id: found.key, subject: first.subject };
  }

  /** The read inbox messages of `id`'s conversation, which undo marks read again. */
  readInbox(id: number): number[] {
    return (this.#store.conversation(id)?.messages ?? [])
      .filter((m) => m.folder !== 'sent' && m.seen)
      .map((m) => m.id);
  }

  /**
   * Marks messages read in Ariadne again, for the assistant's Undo. The
   * inbox is read-only on the server, as for the user's own reading.
   */
  markRead(ids: readonly number[]): void {
    for (const id of ids) this.#store.markSeen(id);
    this.#mail.notify();
  }

  /** The reply draft of the message a reply to `id`'s conversation answers. */
  replyDraft(id: number): DraftBefore | undefined {
    const target = this.#replyTarget(id);
    if (!target) return undefined;
    return { id: target.id, draft: target.draft, head: target.draftHead };
  }

  /**
   * Keeps a reply, reply to all or forward as the conversation's draft,
   * which the reader opens. Its people come from the message's headers
   * unless given. A draft already there stays unless `replace`.
   */
  async draftReply(ask: ReplyDraftAsk): Promise<{
    id: number;
    subject: string;
    head: MailReplyHead;
  }> {
    const target = this.#replyTarget(ask.id);
    if (!target) throw new RpcError('bad_request', GONE);
    if (target.draft !== null && !ask.replace)
      throw new RpcError(
        'bad_request',
        'This conversation already has a reply draft. Read it with read_mail, then pass replace: true to write over it.',
      );
    if (ask.kind === 'forward' && !ask.to?.length)
      throw new RpcError('bad_request', 'Say who to forward it to.');
    const defaults = await this.#outbox.reply(target.id, ask.kind);
    const field = (given: readonly string[] | undefined, fallback: string) =>
      given === undefined ? fallback : given.join(', ');
    const head: MailReplyHead = {
      kind: ask.kind,
      to: field(ask.to, defaults.to),
      cc: field(ask.cc, defaults.cc),
      bcc: field(ask.bcc, defaults.bcc),
      writtenBy: ask.writtenBy,
    };
    // The message may have left the inbox while its headers were fetched.
    if (!this.#store.find(target.id)) throw new RpcError('bad_request', GONE);
    this.#store.setDraft(target.id, ask.text, head);
    this.#mail.notify();
    return { id: target.id, subject: defaults.subject, head };
  }

  /**
   * Puts a reply draft back as it was, for the assistant's Undo, unless
   * the draft is no longer `written`: the user changed it since.
   */
  restoreDraft({ id, draft, head }: DraftBefore, written: string): void {
    const now = this.#store.find(id);
    if (!now) throw new RpcError('bad_request', GONE);
    if (now.draft !== written)
      throw new RpcError(
        'bad_request',
        'that reply draft changed since. Discard it in the Mail view instead',
      );
    this.#store.setDraft(id, null);
    if (draft !== null) this.#store.setDraft(id, draft, head ?? undefined);
    this.#mail.notify();
  }

  /** Keeps a new mail as a draft for the user to read and send. */
  draftNew(fields: MailDraftFields, writtenBy: string): MailDraft {
    return this.#drafts.save(fields, { writtenBy });
  }

  /** The kept new-mail drafts, newest first. */
  drafts(): MailDraft[] {
    return this.#drafts.list();
  }

  /** A kept new-mail draft. */
  findDraft(id: string): MailDraft | undefined {
    return this.#drafts.find(id);
  }

  deleteDraft(id: string): boolean {
    return this.#drafts.delete(id);
  }

  /** The newest inbox message of `id`'s conversation, which a reply answers. */
  #replyTarget(id: number): StoredMessage | undefined {
    return this.#store
      .conversation(id)
      ?.messages.filter((m) => m.folder === 'inbox')
      .at(-1);
  }

  async #text(message: StoredMessage): Promise<ReadMessage> {
    try {
      const { body } = await this.#mail.open(message.id);
      const cut = body.text.length > MAX_READ_TEXT;
      return {
        message,
        text: cut ? `${body.text.slice(0, MAX_READ_TEXT)}…` : body.text,
        cut,
      };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return { message, text: undefined, problem: error.message, cut: false };
    }
  }
}
