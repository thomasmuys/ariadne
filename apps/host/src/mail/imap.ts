import type { MailLogin, MailSignIn } from '@ariadne/contracts';
import { ImapFlow } from 'imapflow';
import { RpcError } from '../rpc.ts';

/** What a folder holds: its UIDVALIDITY and every message's UID. */
export interface FolderState {
  uidValidity: string;
  uids: number[];
}

/** A message's headers, as the list needs them. */
export interface HeaderFetch {
  uid: number;
  headers: Buffer;
  seen: boolean;
  internalDate: Date | undefined;
  /** The server's thread id, where it has one (Gmail's X-GM-THRID). */
  threadId: string | undefined;
}

/** Where a message is: its folder's path and its UID there. */
export interface MessagePlace {
  box: string;
  uid: number;
}

/** A MIME part as BODYSTRUCTURE describes it (imapflow's shape). */
export interface MailPart {
  type: string;
  parameters?: Record<string, string> | undefined;
  encoding?: string | undefined;
  /** Bytes on the server, transfer encoding included. */
  size?: number | undefined;
  disposition?: string | undefined;
  dispositionParameters?: Record<string, string> | undefined;
  childNodes?: MailPart[] | undefined;
}

/** Bytes `start` to `start + length` of a message's MIME part. */
export interface SectionRange {
  /** The part's IMAP section, such as `2` or `1.3`. */
  section: string;
  start: number;
  length: number;
}

/** A folder Ariadne looks for: where messages move to, or the Sent folder. */
export type MailFolderKind = 'archive' | 'trash' | 'sent';

/** Finds a moved message again: by its UID there, else by its Message-ID. */
export interface MovedMessage {
  folder: string;
  /** Its UID there, as the server said, and that folder's UIDVALIDITY. */
  uid: number | undefined;
  uidValidity: string | undefined;
  messageId: string | null;
}

/**
 * One signed-in connection to the account, with the inbox open: read-only
 * until a move or a flag change needs to write.
 */
export interface MailSession {
  /** What folder `box` holds; the inbox is `INBOX`. */
  folderState(box: string): Promise<FolderState>;
  /** The list's headers of `uids` in folder `box`. */
  headers(box: string, uids: number[]): Promise<HeaderFetch[]>;
  /** Whether each of `uids` is read on the server: one FLAGS fetch, no bodies. */
  seen(uids: number[]): Promise<Map<number, boolean>>;
  /**
   * The message's source, up to `maxBytes`, and its MIME structure, in one
   * fetch; undefined when it is gone.
   */
  source(
    at: MessagePlace,
    maxBytes: number,
  ): Promise<{ source: Buffer; structure: MailPart } | undefined>;
  /** The message's MIME structure; undefined when it is gone. */
  structure(at: MessagePlace): Promise<MailPart | undefined>;
  /**
   * Stretches of the message's parts, in one fetch, by section; undefined
   * when the message is gone. A part asked twice gets one of its ranges.
   */
  sections(
    at: MessagePlace,
    ranges: SectionRange[],
  ): Promise<Map<string, Buffer> | undefined>;
  /**
   * The account's folder for `kind`, by its special use or a known name.
   * An account without an archive gets an `Archive` folder; one without a
   * Trash or a Sent folder gets undefined, since deleting must never erase.
   */
  folder(kind: MailFolderKind): Promise<string | undefined>;
  /**
   * Moves an inbox message to `folder`, marked read there when `seen`.
   * `inboxUidValidity` is the inbox's as Ariadne listed it: under another,
   * the UID may name a different message, and nothing moves. Returns its
   * UID in that folder and the folder's UIDVALIDITY when the server says
   * (UIDPLUS).
   */
  move(
    uid: number,
    folder: string,
    options: { seen: boolean; inboxUidValidity: string | null },
  ): Promise<Pick<MovedMessage, 'uid' | 'uidValidity'>>;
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

/** Headers the inbox list and its conversations read. */
const LIST_HEADERS = [
  'from',
  'to',
  'cc',
  'subject',
  'date',
  'message-id',
  'in-reply-to',
  'references',
];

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

/** Makes sure `box` is the open folder, read-only if it was another. */
async function boxOpen(client: ImapFlow, box: string): Promise<void> {
  const open = client.mailbox;
  if (open && open.path === box) return;
  await client.mailboxOpen(box, { readOnly: true });
}

/** Makes sure the inbox is the open folder, read-only if it was closed. */
const inboxOpen = (client: ImapFlow) => boxOpen(client, 'INBOX');

/**
 * Without MOVE, imapflow copies, flags \Deleted and expunges, and without
 * UIDPLUS that EXPUNGE erases every message flagged \Deleted in the folder,
 * also ones another app flagged. Ariadne never erases mail, so it refuses.
 */
function requireMove(client: ImapFlow): void {
  if (client.capabilities.has('MOVE') || client.capabilities.has('IMAP4rev2'))
    return;
  throw new RpcError(
    'bad_request',
    'This mail server can’t move messages without erasing others, so Ariadne leaves them where they are.',
  );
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
  if (kind === 'sent') return marked('\\Sent');
  // Gmail has no archive folder: All Mail is where archived mail lives.
  // Elsewhere \\All can be a read-only virtual folder.
  const all = marked('\\All');
  const gmail = all && /^\[(Gmail|Google Mail)\]\//.test(all) ? all : undefined;
  const found = marked('\\Archive') ?? gmail;
  if (found) return found;
  const created = await client.mailboxCreate(ARCHIVE_NAME);
  return created.path;
}

/** Moves `uid` from the open folder to `to`; its UID there, if known. */
async function moveOne(
  client: ImapFlow,
  uid: number,
  to: string,
): Promise<Pick<MovedMessage, 'uid' | 'uidValidity'>> {
  requireMove(client);
  const moved = await client.messageMove(String(uid), to, { uid: true });
  if (!moved)
    throw new RpcError('bad_request', 'The mail server did not move it.');
  const target = moved.uidMap?.get(uid);
  return {
    uid: target,
    uidValidity:
      target === undefined || moved.uidValidity === undefined
        ? undefined
        : String(moved.uidValidity),
  };
}

/**
 * Moves `uid` marked read there. A message read on the server already
 * keeps its flag whatever happens; one Ariadne flags goes back to unread
 * if the move fails, since it stays in the inbox.
 */
async function moveAsRead(
  client: ImapFlow,
  uid: number,
  to: string,
): Promise<Pick<MovedMessage, 'uid' | 'uidValidity'>> {
  const found = await client.fetchOne(
    String(uid),
    { uid: true, flags: true },
    { uid: true },
  );
  if (found && found.flags?.has('\\Seen')) return moveOne(client, uid, to);
  await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
  try {
    return await moveOne(client, uid, to);
  } catch (error) {
    await client
      .messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
      .catch(() => undefined);
    throw error;
  }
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
  { folder, uid, uidValidity, messageId }: MovedMessage,
): Promise<{ uid: number | undefined } | null> {
  requireMove(client);
  try {
    const opened = await client.mailboxOpen(folder, { readOnly: false });
    // A UID names the same message only under the same UIDVALIDITY.
    const same =
      uid !== undefined && String(opened.uidValidity) === uidValidity;
    const present = same
      ? await client.search({ uid: String(uid) }, { uid: true })
      : [];
    const there =
      same && Array.isArray(present) && present.includes(uid) ? uid : undefined;
    const found = there ?? (await findByMessageId(client, messageId));
    if (found === undefined) return null;
    const back = await moveOne(client, found, 'INBOX');
    await writableInbox(client);
    return { uid: back.uid ?? (await findByMessageId(client, messageId)) };
  } finally {
    // Whatever happened, the session goes back to the inbox, also when a
    // failed open left no folder open.
    await inboxOpen(client);
  }
}

async function structureOf(
  client: ImapFlow,
  { box, uid }: MessagePlace,
): Promise<MailPart | undefined> {
  await boxOpen(client, box);
  const message = await client.fetchOne(
    String(uid),
    { uid: true, bodyStructure: true },
    { uid: true },
  );
  return message ? structureFrom(message) : undefined;
}

/**
 * A message's structure, or one text part when the server sent none or
 * imapflow dropped one too large to read: the message still opens, with
 * no files listed.
 */
function structureFrom(message: { bodyStructure?: MailPart | undefined }) {
  return message.bodyStructure ?? { type: 'text/plain' };
}

async function sectionsOf(
  client: ImapFlow,
  { box, uid }: MessagePlace,
  ranges: SectionRange[],
): Promise<Map<string, Buffer> | undefined> {
  if (ranges.length === 0) return new Map();
  await boxOpen(client, box);
  const bodyParts = ranges.map(({ section, start, length }) => ({
    key: section,
    start,
    maxLength: length,
  }));
  const message = await client.fetchOne(
    String(uid),
    { uid: true, bodyParts },
    { uid: true },
  );
  return message ? (message.bodyParts ?? new Map()) : undefined;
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
    move: (uid, folder, { seen, inboxUidValidity }) =>
      guard(async () => {
        requireMove(client);
        await writableInbox(client);
        const now = client.mailbox ? String(client.mailbox.uidValidity) : '';
        if (inboxUidValidity !== null && now !== inboxUidValidity)
          throw new RpcError(
            'bad_request',
            'The inbox changed on the server. Press Check now, then try again.',
          );
        return seen
          ? moveAsRead(client, uid, folder)
          : moveOne(client, uid, folder);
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
    folderState: (box) =>
      guard(async () => {
        await boxOpen(client, box);
        const mailbox = client.mailbox;
        const uids = await client.search({ all: true }, { uid: true });
        // Never report an empty folder for a search that failed: a sync
        // would drop every listed message with its triage and draft.
        if (!mailbox || !Array.isArray(uids))
          throw new RpcError(
            'bad_request',
            box === 'INBOX'
              ? 'The inbox could not be read.'
              : `${box} could not be read.`,
          );
        return { uidValidity: String(mailbox.uidValidity), uids };
      }),
    headers: (box, uids) =>
      guard(async () => {
        if (uids.length === 0) return [];
        await boxOpen(client, box);
        const found: HeaderFetch[] = [];
        // The thread id is asked only where the server has one.
        const query = {
          uid: true,
          flags: true,
          internalDate: true,
          threadId: true,
          headers: LIST_HEADERS,
        };
        for await (const message of client.fetch(uids, query, { uid: true })) {
          const date = message.internalDate;
          found.push({
            uid: message.uid,
            headers: message.headers ?? Buffer.alloc(0),
            seen: message.flags?.has('\\Seen') ?? false,
            internalDate: date instanceof Date ? date : undefined,
            // Server-made, so kept short: Gmail's are 19 digits.
            threadId: message.threadId?.slice(0, 64) || undefined,
          });
        }
        return found;
      }),
    seen: (uids) =>
      guard(async () => {
        const found = new Map<number, boolean>();
        if (uids.length === 0) return found;
        await inboxOpen(client);
        const asked = new Set(uids);
        // One short range instead of a list of hundreds of UIDs.
        const range = `${Math.min(...uids)}:${Math.max(...uids)}`;
        const query = { uid: true, flags: true };
        for await (const message of client.fetch(range, query, { uid: true }))
          if (asked.has(message.uid))
            found.set(message.uid, message.flags?.has('\\Seen') ?? false);
        return found;
      }),
    source: ({ box, uid }, maxBytes) =>
      guard(async () => {
        await boxOpen(client, box);
        const message = await client.fetchOne(
          String(uid),
          { uid: true, source: { maxLength: maxBytes }, bodyStructure: true },
          { uid: true },
        );
        return message && message.source
          ? { source: message.source, structure: structureFrom(message) }
          : undefined;
      }),
    structure: (at) => guard(() => structureOf(client, at)),
    sections: (at, ranges) => guard(() => sectionsOf(client, at, ranges)),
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
