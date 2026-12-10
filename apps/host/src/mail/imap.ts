import type { MailLogin, MailSignIn } from '@ariadne/contracts';
import { ImapFlow } from 'imapflow';
import { RpcError } from '../rpc.ts';

/** What the inbox holds: its UIDVALIDITY and every message's UID. */
export interface InboxState {
  uidValidity: string;
  uids: number[];
}

/** A message's headers, as the list needs them. */
export interface HeaderFetch {
  uid: number;
  headers: Buffer;
  seen: boolean;
  internalDate: Date | undefined;
}

/** One signed-in connection to the account, with the inbox open read-only. */
export interface MailSession {
  inbox(): Promise<InboxState>;
  headers(uids: number[]): Promise<HeaderFetch[]>;
  /** The message's source, up to `maxBytes`; undefined when it is gone. */
  source(uid: number, maxBytes: number): Promise<Buffer | undefined>;
  /** Whether the connection still works. */
  readonly usable: boolean;
  close(): Promise<void>;
}

/** Signs in and opens the inbox; the IMAP server, or a stand-in in tests. */
export type OpenMailSession = (login: MailLogin) => Promise<MailSession>;

/** Headers the inbox list reads. */
const LIST_HEADERS = ['from', 'subject', 'date', 'message-id'];

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

/** A server on this computer, where a plain connection is fine. */
export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host.toLowerCase());
}

/**
 * Port 993 speaks TLS from the start. Any other port must upgrade with
 * STARTTLS before the password is sent, except on this computer (a local
 * bridge or a test server).
 */
export function transport({
  host,
  port,
}: Pick<MailLogin['account'], 'host' | 'port'>) {
  if (port === 993) return { secure: true };
  return isLoopback(host)
    ? { secure: false }
    : { secure: false, doSTARTTLS: true };
}

/** The server refused the user name or password. */
export class MailRefused extends RpcError {}

/** What to say when the server refuses the account's sign-in. */
function refusedText(signIn: MailSignIn): string {
  return signIn === 'microsoft'
    ? 'Microsoft refused the sign-in. Sign in with Microsoft again; a work account may need its admin to allow IMAP.'
    : 'The server refused the user name or app password. Check both, and use an app password if the account has two-step sign-in.';
}

/** An IMAP error in words the user can act on; never the secret. */
export function mailError(
  error: unknown,
  { host, signIn }: Pick<MailLogin['account'], 'host' | 'signIn'>,
): RpcError {
  if (error instanceof RpcError) return error;
  const details = error as {
    code?: unknown;
    authenticationFailed?: unknown;
    tlsFailed?: unknown;
  };
  if (details.authenticationFailed === true)
    return new MailRefused('bad_request', refusedText(signIn));
  if (details.tlsFailed === true)
    return new RpcError(
      'bad_request',
      `${host} does not offer an encrypted connection on that port. Use port 993.`,
    );
  if (details.code === 'ENOTFOUND' || details.code === 'EAI_AGAIN')
    return new RpcError('bad_request', `Ariadne cannot find ${host}.`);
  if (details.code === 'ECONNREFUSED')
    return new RpcError(
      'bad_request',
      `${host} refused the connection. Check the server and port.`,
    );
  if (details.code === 'ETIMEDOUT' || details.code === 'ETIMEOUT')
    return new RpcError('bad_request', `${host} did not answer in time.`);
  return new RpcError(
    'bad_request',
    `Ariadne could not reach the mail on ${host}.`,
  );
}

/** Opens an IMAP session with imapflow. */
export const openImapSession: OpenMailSession = async ({ account, secret }) => {
  const client = new ImapFlow({
    host: account.host,
    port: account.port,
    ...transport(account),
    // A Microsoft account signs in with its access token (XOAUTH2).
    auth:
      account.signIn === 'microsoft'
        ? { user: account.user, accessToken: secret }
        : { user: account.user, pass: secret },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
  });
  // Errors also reject the call that is waiting; without a listener a
  // dropped connection would crash the host.
  client.on('error', () => undefined);
  try {
    await client.connect();
    await client.mailboxOpen('INBOX', { readOnly: true });
  } catch (error) {
    client.close();
    throw mailError(error, account);
  }
  return imapSession(client, account);
};

function imapSession(
  client: ImapFlow,
  account: MailLogin['account'],
): MailSession {
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw mailError(error, account);
    }
  };
  return {
    get usable() {
      return client.usable;
    },
    inbox: () =>
      guard(async () => {
        const mailbox = client.mailbox;
        const uids = await client.search({ all: true }, { uid: true });
        return {
          uidValidity: mailbox ? String(mailbox.uidValidity) : '',
          uids: Array.isArray(uids) ? uids : [],
        };
      }),
    headers: (uids) =>
      guard(async () => {
        if (uids.length === 0) return [];
        const found: HeaderFetch[] = [];
        const query = {
          uid: true,
          flags: true,
          internalDate: true,
          headers: LIST_HEADERS,
        };
        for await (const message of client.fetch(uids, query, { uid: true })) {
          const date = message.internalDate;
          found.push({
            uid: message.uid,
            headers: message.headers ?? Buffer.alloc(0),
            seen: message.flags?.has('\\Seen') ?? false,
            internalDate: date instanceof Date ? date : undefined,
          });
        }
        return found;
      }),
    source: (uid, maxBytes) =>
      guard(async () => {
        const message = await client.fetchOne(
          String(uid),
          { uid: true, source: { maxLength: maxBytes } },
          { uid: true },
        );
        return message ? message.source : undefined;
      }),
    close: async () => {
      try {
        await client.logout();
      } catch {
        // The connection is already gone; nothing is left to close.
        client.close();
      }
    },
  };
}
