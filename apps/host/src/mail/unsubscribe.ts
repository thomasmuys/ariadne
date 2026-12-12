import type {
  MailUnsubscribed,
  MailUnsubscribeOffer,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import type { WebFetcher } from '../web-fetch.ts';
import type { Mail, OpenedMessage } from './mail.ts';
import type { SendMail } from './smtp.ts';
import { MailStore, type StoredMessage } from './store.ts';
import {
  unsubscribeShown,
  type UnsubscribeMail,
} from './unsubscribe-header.ts';

/** Messages of a conversation looked at for a header, the asked one first. */
const LOOKED_AT = 3;
/** How long the sender's site has to take a one-click request. */
const ONE_CLICK_TIMEOUT_MS = 15_000;
/** What a one-click request sends, as RFC 8058 sets it. */
const ONE_CLICK_FORM = 'List-Unsubscribe=One-Click';

const GONE = 'That message is no longer there.';
const NONE = 'This mail has no unsubscribe link.';

export interface MailUnsubscriberOptions {
  db: WorkspaceDb;
  mail: Pick<Mail, 'open' | 'sender'>;
  send: SendMail;
  web: Pick<WebFetcher, 'post'>;
}

/** A message whose header offers to unsubscribe, opened. */
type Offered = OpenedMessage & {
  unsubscribe: NonNullable<OpenedMessage['unsubscribe']>;
};

/**
 * Unsubscribes from a mailing list in one step, by the List-Unsubscribe
 * header of a conversation's mail: a one-click request to the sender's
 * site when the header offers it (RFC 8058), else a mail to the list from
 * the account. A list that only takes its web page is left to the app,
 * which opens it once the user says so. Agents and the assistant
 * unsubscribe through the same rules.
 */
export class MailUnsubscriber {
  readonly #store: MailStore;
  readonly #mail: MailUnsubscriberOptions['mail'];
  readonly #send: SendMail;
  readonly #web: MailUnsubscriberOptions['web'];
  /** Unsubscribes on their way, by message: a second press joins the first. */
  readonly #running = new Map<number, Promise<MailUnsubscribed>>();

  constructor({ db, mail, send, web }: MailUnsubscriberOptions) {
    this.#store = new MailStore(db);
    this.#mail = mail;
    this.#send = send;
    this.#web = web;
  }

  /** How message `id`'s conversation offers to unsubscribe, or null. */
  async options(id: number): Promise<MailUnsubscribeOffer | null> {
    const found = await this.#offered(id);
    const shown = found && unsubscribeShown(found.unsubscribe);
    if (!found || !shown) return null;
    return { ...shown, messageId: found.row.id, from: found.row.from };
  }

  /**
   * Unsubscribes by message `id`'s conversation's header. Throws, in words
   * for the user, when it offers none, only a web page, or neither way
   * went through.
   */
  unsubscribe(id: number): Promise<MailUnsubscribed> {
    const running = this.#running.get(id);
    if (running) return running;
    const run = this.#unsubscribe(id).finally(() => this.#running.delete(id));
    this.#running.set(id, run);
    return run;
  }

  async #unsubscribe(id: number): Promise<MailUnsubscribed> {
    const found = await this.#offered(id);
    if (!found) throw new RpcError('bad_request', NONE);
    const { row, unsubscribe } = found;
    const { web, oneClick, mail } = unsubscribe;
    const from = row.from;
    if (web && oneClick) {
      const problem = await this.#oneClick(web);
      if (problem === undefined) return { via: 'one-click', from };
      if (!mail) throw new RpcError('bad_request', problem);
      console.warn('[mail] one-click unsubscribe failed; sending the mail');
    }
    if (mail) {
      await this.#sendMail(mail);
      return { via: 'mail', from };
    }
    throw new RpcError(
      'bad_request',
      'This list only takes unsubscribes on its web page. Press Unsubscribe in the Mail view to open it.',
    );
  }

  /** Sends the one-click request; why it failed, or undefined once done. */
  async #oneClick(url: string): Promise<string | undefined> {
    const site = new URL(url).host;
    try {
      const answer = await this.#web.post(url, {
        form: ONE_CLICK_FORM,
        timeoutMs: ONE_CLICK_TIMEOUT_MS,
      });
      if (answer.ok) return undefined;
      return answer.status >= 300 && answer.status < 400
        ? `${site} sent Ariadne to another page instead of unsubscribing.`
        : `${site} refused the unsubscribe (it answered ${answer.status}).`;
    } catch (error) {
      console.warn('[mail] one-click unsubscribe failed', error);
      return `Ariadne could not reach ${site} to unsubscribe.`;
    }
  }

  /** Sends the unsubscribe mail from the account, to that address only. */
  async #sendMail({ to, subject, body }: UnsubscribeMail): Promise<void> {
    const sender = this.#mail.sender();
    await this.#send({
      ...sender,
      mail: {
        from: sender.user,
        to: [{ name: '', address: to }],
        cc: [],
        bcc: [],
        subject: subject || 'unsubscribe',
        text: body || 'unsubscribe',
        files: [],
        inReplyTo: undefined,
        references: [],
      },
    });
  }

  /**
   * Message `id` opened, when its header offers to unsubscribe, else the
   * newest of its conversation's other messages from the same sender that
   * does, so a reply threaded in never names another list. Only `id`
   * itself must open: the others are tried as they come.
   */
  async #offered(id: number): Promise<Offered | undefined> {
    const asked = this.#store.find(id);
    if (!asked) throw new RpcError('bad_request', GONE);
    const sender = asked.from.address.toLowerCase();
    const others = (this.#store.conversation(id)?.messages ?? [])
      .filter(
        (message) =>
          message.id !== id &&
          message.folder !== 'sent' &&
          message.from.address.toLowerCase() === sender,
      )
      .reverse();
    const candidates = [
      ...(asked.folder === 'sent' ? [] : [asked]),
      ...others,
    ].slice(0, LOOKED_AT);
    for (const message of candidates) {
      const opened = await this.#open(message, message.id === id);
      const unsubscribe = opened?.unsubscribe;
      if (opened && unsubscribe) return { ...opened, unsubscribe };
    }
    return undefined;
  }

  async #open(
    message: StoredMessage,
    must: boolean,
  ): Promise<OpenedMessage | undefined> {
    try {
      return await this.#mail.open(message.id);
    } catch (error) {
      if (must) throw error;
      console.warn('[mail] could not open a message for its header', error);
      return undefined;
    }
  }
}
