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

/** Where a message can be moved out of the inbox to. */
export type MailFolderKind = 'archive' | 'trash';

/** Finds a moved message again: by its UID there, else by its Message-ID. */
export interface MovedMessage {
  folder: string;
  uid: number | undefined;
  messageId: string | null;
}

/**
 * One signed-in connection to the account, with the inbox open: read-only
 * until a move or a flag change needs to write.
 */
export interface MailSession {
  inbox(): Promise<InboxState>;
  headers(uids: number[]): Promise<HeaderFetch[]>;
  /** The message's source, up to `maxBytes`; undefined when it is gone. */
  source(uid: number, maxBytes: number): Promise<Buffer | undefined>;
  /**
   * The account's folder for `kind`, by its special use or a known name.
   * An account without an archive gets an `Archive` folder; one without a
   * Trash gets undefined, since deleting must never erase.
   */
  folder(kind: MailFolderKind): Promise<string | undefined>;
  /**
   * Moves an inbox message to `folder`, marked read there when `seen`.
   * Returns its UID in that folder when the server says (UIDPLUS).
   */
  move(
    uid: number,
    folder: string,
    seen: boolean,
  ): Promise<{ uid: number | undefined }>;
  /** Moves a message back to the inbox; its new UID there, if found. */
  moveBack(moved: MovedMessage): Promise<{ uid: number | undefined } | null>;
  /** Takes the \Seen flag off an inbox message on the server. */
  markUnseen(uid: number): Promise<void>;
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

/** Where archived mail goes when the account has no folder marked for it. */
const ARCHIVE_NAME = 'Archive';

/** Opens the inbox for writing, if it is not open that way already. */
async function writableInbox(client: ImapFlow): Promise<void> {
  const open = client.mailbox;
  if (open && open.path === 'INBOX' && !open.readOnly) return;
  await client.mailboxOpen('INBOX', { readOnly: false });
}

async function findFolder(
  client: ImapFlow,
  kind: MailFolderKind,
): Promise<string | undefined> {
  // imapflow fills `specialUse` from the server's flags, or from known
  // names such as Deleted Items, when the server marks none.
  const folders = await client.list({});
  const marked = (use: string) =>
    folders.find((folder) => folder.specialUse === use)?.path;
  if (kind === 'trash') return marked('\\Trash');
  // Gmail has no archive folder: All Mail is where archived mail lives.
  const found = marked('\\Archive') ?? marked('\\All');
  if (found) return found;
  const created = await client.mailboxCreate(ARCHIVE_NAME);
  return created.path;
}

/** Moves `uid` from the open folder to `to`; its UID there, if known. */
async function moveOne(
  client: ImapFlow,
  uid: number,
  to: string,
): Promise<{ uid: number | undefined }> {
  const moved = await client.messageMove(String(uid), to, { uid: true });
  if (!moved)
    throw new RpcError('bad_request', 'The mail server did not move it.');
  return { uid: moved.uidMap?.get(uid) };
}

/** The newest message in the open folder with this Message-ID. */
async function findByMessageId(
  client: ImapFlow,
  messageId: string | null,
): Promise<number | undefined> {
  if (!messageId) return undefined;
  const found = await client.search(
    { header: { 'message-id': messageId } },
    { uid: true },
  );
  return Array.isArray(found) && found.length > 0
    ? Math.max(...found)
    : undefined;
}

async function moveBack(
  client: ImapFlow,
  { folder, uid, messageId }: MovedMessage,
): Promise<{ uid: number | undefined } | null> {
  try {
    await client.mailboxOpen(folder, { readOnly: false });
    const present =
      uid === undefined
        ? []
        : await client.search({ uid: String(uid) }, { uid: true });
    const there =
      uid !== undefined && Array.isArray(present) && present.includes(uid)
        ? uid
        : undefined;
    const found = there ?? (await findByMessageId(client, messageId));
    if (found === undefined) return null;
    const back = await moveOne(client, found, 'INBOX');
    await writableInbox(client);
    return { uid: back.uid ?? (await findByMessageId(client, messageId)) };
  } finally {
    // Whatever happened, the session goes back to the inbox.
    if (client.mailbox && client.mailbox.path !== 'INBOX')
      await client.mailboxOpen('INBOX', { readOnly: true });
  }
}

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
  const folders = new Map<MailFolderKind, string | undefined>();
  return {
    folder: (kind) =>
      guard(async () => {
        if (!folders.has(kind))
          folders.set(kind, await findFolder(client, kind));
        return folders.get(kind);
      }),
    move: (uid, folder, seen) =>
      guard(async () => {
        await writableInbox(client);
        if (seen)
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        return moveOne(client, uid, folder);
      }),
    moveBack: (moved) => guard(() => moveBack(client, moved)),
    markUnseen: (uid) =>
      guard(async () => {
        await writableInbox(client);
        await client.messageFlagsRemove(String(uid), ['\\Seen'], {
          uid: true,
        });
      }),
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
