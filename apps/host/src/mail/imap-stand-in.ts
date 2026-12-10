import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in IMAP server for tests and end-to-end runs: one user, an inbox
 * and a few folders, plain text on loopback. It speaks just enough
 * IMAP4rev1 (with MOVE, UIDPLUS and SPECIAL-USE) for imapflow to sign in,
 * list folders, open them, search, fetch headers and sources, move
 * messages and change their \Seen flag. Never point it at anything but
 * this computer.
 */

export interface StandInMessage {
  /** The whole message, headers and body, with CRLF or LF line ends. */
  raw: string;
  seen?: boolean;
  internalDate?: Date;
}

export interface ImapStandIn {
  port: number;
  /** Adds a message to the inbox and returns its UID. */
  add(message: StandInMessage): number;
  /** Takes a message out of a folder (`INBOX` by default). */
  remove(uid: number, folder?: string): void;
  /** Sets or clears an inbox message's \\Seen flag, as another mail app would. */
  setSeen(uid: number, seen: boolean): void;
  /** Starts the inbox over under a new UIDVALIDITY, as servers rarely do. */
  renumber(): void;
  /** What a folder holds now (`INBOX` by default): UIDs, seen flags, subjects. */
  messages(folder?: string): { uid: number; seen: boolean; subject: string }[];
  /** The folders other than the inbox, by name. */
  folders(): string[];
  /** Deletes a folder, as the user might in another app. */
  dropFolder(name: string): void;
  /** How many sign-ins it accepted. */
  readonly logins: number;
  close(): Promise<void>;
}

export interface ImapStandInOptions {
  user: string;
  /** The password LOGIN takes, and the access token XOAUTH2 takes. */
  password: string;
  messages?: StandInMessage[];
  port?: number;
  /**
   * Folders beside the inbox and their special use (`\\Archive`,
   * `\\Trash`, `\\All`, or none). Left out: Archive and Trash.
   */
  folders?: { name: string; use?: string }[];
  /** Leave out UIDPLUS, so a MOVE doesn't say where the message went. */
  noUidPlus?: boolean;
  /** Leave out MOVE, as old servers do. */
  noMove?: boolean;
}

interface Stored {
  uid: number;
  raw: Buffer;
  seen: boolean;
  internalDate: Date;
}

/** A folder: its messages, UIDs and special use. */
interface Folder {
  name: string;
  use: string | undefined;
  uidValidity: number;
  nextUid: number;
  messages: Stored[];
}

const DEFAULT_FOLDERS = [
  { name: 'Archive', use: '\\Archive' },
  { name: 'Trash', use: '\\Trash' },
];

/** Largest command it reads, literals included; a client past it is dropped. */
const MAX_COMMAND_BYTES = 1_000_000;

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

function imapDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getUTCDate())}-${MONTHS[date.getUTCMonth()] ?? 'Jan'}-${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
}

/**
 * The user and access token in a base64 XOAUTH2 answer
 * (`user=…^Aauth=Bearer …^A^A`), or empty strings for anything else.
 */
export function xoauth2Login(base64: string): { user: string; token: string } {
  const [user = '', auth = ''] = Buffer.from(base64, 'base64')
    .toString('utf8')
    .split('\x01');
  return {
    user: user.startsWith('user=') ? user.slice(5) : '',
    token: auth.startsWith('auth=Bearer ') ? auth.slice(12) : '',
  };
}

function crlf(text: string): Buffer {
  return Buffer.from(text.replace(/\r?\n/g, '\r\n'));
}

/** Header lines whose names are in `fields`, folded lines kept. */
function headerFields(raw: Buffer, fields: Set<string>): Buffer {
  const text = raw.toString('utf8');
  const end = text.indexOf('\r\n\r\n');
  const lines = (end === -1 ? text : text.slice(0, end)).split('\r\n');
  const out: string[] = [];
  let keep = false;
  for (const line of lines) {
    if (line.startsWith(' ') || line.startsWith('\t')) {
      if (keep) out.push(line);
      continue;
    }
    keep = fields.has(line.slice(0, line.indexOf(':')).trim().toLowerCase());
    if (keep) out.push(line);
  }
  return Buffer.from(`${out.join('\r\n')}\r\n\r\n`);
}

/** The UIDs a set like `1,4:6,9:*` names among `all`. */
function inSet(set: string, all: number[]): number[] {
  const max = all.at(-1) ?? 0;
  const wanted = (uid: number) =>
    set.split(',').some((part) => {
      const [from = '', to = from] = part.split(':');
      const low = from === '*' ? max : Number(from);
      const high = to === '*' ? max : Number(to);
      return uid >= Math.min(low, high) && uid <= Math.max(low, high);
    });
  return all.filter(wanted);
}

/** Splits a command's arguments: atoms, quoted strings and (…) lists. */
function words(line: string): string[] {
  const found: string[] = [];
  let at = 0;
  while (at < line.length) {
    const char = line[at];
    if (char === ' ') {
      at += 1;
    } else if (char === '"') {
      let value = '';
      at += 1;
      while (at < line.length && line[at] !== '"') {
        if (line[at] === '\\') at += 1;
        value += line[at] ?? '';
        at += 1;
      }
      found.push(value);
      at += 1;
    } else {
      const end = line.indexOf(' ', at);
      const stop = end === -1 ? line.length : end;
      found.push(line.slice(at, stop));
      at = stop;
    }
  }
  return found;
}

export async function startImapStandIn(
  options: ImapStandInOptions,
): Promise<ImapStandIn> {
  let logins = 0;
  const folder = (name: string, use?: string): Folder => ({
    name,
    use,
    uidValidity: 1,
    nextUid: 1,
    messages: [],
  });
  const inbox = folder('INBOX');
  const folders = new Map<string, Folder>([['INBOX', inbox]]);
  for (const { name, use } of options.folders ?? DEFAULT_FOLDERS)
    folders.set(name, folder(name, use));
  const add = (message: StandInMessage) => {
    const uid = inbox.nextUid++;
    inbox.messages.push({
      uid,
      raw: crlf(message.raw),
      seen: message.seen ?? false,
      internalDate: message.internalDate ?? new Date(),
    });
    return uid;
  };
  for (const message of options.messages ?? []) add(message);

  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    serve(socket, {
      check: (user, password) => {
        const ok = user === options.user && password === options.password;
        if (ok) logins += 1;
        return ok;
      },
      folders,
      capabilities: CAPABILITIES.split(' ')
        .filter(
          (name) =>
            !(options.noUidPlus && name === 'UIDPLUS') &&
            !(options.noMove && name === 'MOVE'),
        )
        .join(' '),
    });
  });
  server.on('error', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, '127.0.0.1', resolve),
  );
  return {
    port: (server.address() as AddressInfo).port,
    add,
    remove(uid, name = 'INBOX') {
      const messages = folders.get(name)?.messages ?? [];
      const index = messages.findIndex((message) => message.uid === uid);
      if (index !== -1) messages.splice(index, 1);
    },
    setSeen(uid, seen) {
      const message = inbox.messages.find((stored) => stored.uid === uid);
      if (message) message.seen = seen;
    },
    renumber() {
      inbox.uidValidity += 1;
      for (const message of inbox.messages) message.uid = inbox.nextUid++;
    },
    messages: (name = 'INBOX') =>
      (folders.get(name)?.messages ?? []).map(({ uid, seen, raw }) => ({
        uid,
        seen,
        subject: /^Subject: (.*)$/im.exec(raw.toString('utf8'))?.[1] ?? '',
      })),
    folders: () => [...folders.keys()].filter((name) => name !== 'INBOX'),
    dropFolder: (name) => void folders.delete(name),
    get logins() {
      return logins;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

interface Mailbox {
  check(user: string, password: string): boolean;
  folders: Map<string, Folder>;
  capabilities: string;
}

/** One connection's state: signed in, and the folder it has open. */
interface Session {
  signedIn: boolean;
  selected: Folder | undefined;
  readOnly: boolean;
  end(): void;
}

interface Command {
  tag: string;
  command: string;
  args: string[];
  mailbox: Mailbox;
  send: (text: string | Buffer) => void;
  session: Session;
}

const CAPABILITIES =
  'IMAP4rev1 LITERAL+ SASL-IR AUTH=XOAUTH2 MOVE UIDPLUS SPECIAL-USE';

/** Commands that work before signing in. */
const OPEN_COMMANDS = new Set([
  'CAPABILITY',
  'NOOP',
  'LOGOUT',
  'LOGIN',
  'AUTHENTICATE',
]);

function signedIn({ tag, send, session, mailbox }: Command, ok: boolean): void {
  session.signedIn = ok;
  send(
    ok
      ? `${tag} OK [CAPABILITY ${mailbox.capabilities}] Signed in\r\n`
      : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`,
  );
}

/** A folder by name; INBOX in any case, as IMAP has it. */
function folderNamed(mailbox: Mailbox, name: string): Folder | undefined {
  return mailbox.folders.get(name.toUpperCase() === 'INBOX' ? 'INBOX' : name);
}

const COMMANDS: Record<string, (command: Command) => void> = {
  CAPABILITY: ({ tag, send, mailbox }) =>
    send(`* CAPABILITY ${mailbox.capabilities}\r\n${tag} OK done\r\n`),
  NOOP: ({ tag, send }) => send(`${tag} OK done\r\n`),
  CLOSE: ({ tag, send, session }) => {
    session.selected = undefined;
    send(`${tag} OK done\r\n`);
  },
  LOGOUT: ({ tag, send, session }) => {
    send(`* BYE\r\n${tag} OK done\r\n`);
    session.end();
  },
  LOGIN: (command) =>
    signedIn(
      command,
      command.mailbox.check(command.args[0] ?? '', command.args[1] ?? ''),
    ),
  // Only XOAUTH2 with its answer on the command line (SASL-IR).
  AUTHENTICATE: (command) => {
    const [kind = '', answer = ''] = command.args;
    const { user, token } = xoauth2Login(answer);
    signedIn(
      command,
      kind.toUpperCase() === 'XOAUTH2' && command.mailbox.check(user, token),
    );
  },
  // `LIST "" ""` asks for the delimiter; anything else lists every folder.
  LIST: ({ tag, args, send, mailbox }) => {
    const lines =
      args[1] === ''
        ? ['* LIST (\\Noselect) "/" ""']
        : [...mailbox.folders.values()].map(
            ({ name, use }) =>
              `* LIST (\\HasNoChildren${use ? ` ${use}` : ''}) "/" "${name}"`,
          );
    send(`${lines.join('\r\n')}\r\n${tag} OK done\r\n`);
  },
  CREATE: ({ tag, args, send, mailbox }) => {
    const name = args[0] ?? '';
    if (!name || folderNamed(mailbox, name)) {
      send(`${tag} NO [ALREADYEXISTS] Folder exists\r\n`);
      return;
    }
    mailbox.folders.set(name, {
      name,
      use: undefined,
      uidValidity: 1,
      nextUid: 1,
      messages: [],
    });
    send(`${tag} OK Created\r\n`);
  },
  SUBSCRIBE: ({ tag, send }) => send(`${tag} OK done\r\n`),
  SELECT: (command) => open(command),
  EXAMINE: (command) => open(command),
  UID: (command) => uidCommand(command),
};

function open({ tag, command, args, mailbox, send, session }: Command): void {
  const found = folderNamed(mailbox, args[0] ?? '');
  if (!found) {
    session.selected = undefined;
    send(`${tag} NO No such folder\r\n`);
    return;
  }
  session.selected = found;
  session.readOnly = command === 'EXAMINE';
  send(
    `* FLAGS (\\Seen \\Deleted)\r\n* ${found.messages.length} EXISTS\r\n* 0 RECENT\r\n` +
      `* OK [UIDVALIDITY ${found.uidValidity}] UIDs valid\r\n` +
      `* OK [UIDNEXT ${found.nextUid}] Predicted next UID\r\n` +
      `${tag} OK ${session.readOnly ? '[READ-ONLY]' : '[READ-WRITE]'} Opened\r\n`,
  );
}

/** Serves one connection: reads lines (and literals) and answers each command. */
function serve(socket: Socket, mailbox: Mailbox): void {
  let buffer = Buffer.alloc(0);
  let pending: { line: string; need: number } | undefined;
  const send = (text: string | Buffer) => {
    if (!socket.destroyed) socket.write(text);
  };
  send(`* OK [CAPABILITY ${mailbox.capabilities}] Stand-in ready\r\n`);

  const session: Session = {
    signedIn: false,
    selected: undefined,
    readOnly: true,
    end: () => socket.end(),
  };
  const run = (line: string) => {
    const [tag = '*', name = '', ...args] = words(line);
    const command = name.toUpperCase();
    const answer = COMMANDS[command];
    if (!answer) send(`${tag} BAD Not supported by the stand-in\r\n`);
    else if (!session.signedIn && !OPEN_COMMANDS.has(command))
      send(`${tag} NO Sign in first\r\n`);
    else answer({ tag, command, args, mailbox, send, session });
  };

  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > MAX_COMMAND_BYTES) {
      socket.destroy();
      return;
    }
    for (;;) {
      if (pending) {
        if (buffer.length < pending.need) return;
        const literal = buffer.subarray(0, pending.need).toString('utf8');
        buffer = buffer.subarray(pending.need);
        // A literal is one argument: quote it for `words`.
        pending.line += `"${literal.replace(/["\\]/g, '\\$&')}"`;
        const end = buffer.indexOf('\r\n');
        if (end === -1) return;
        const rest = buffer.subarray(0, end).toString('utf8');
        buffer = buffer.subarray(end + 2);
        const line = pending.line + rest;
        pending = undefined;
        if (!startLiteral(line)) run(line);
        continue;
      }
      const end = buffer.indexOf('\r\n');
      if (end === -1) return;
      const line = buffer.subarray(0, end).toString('utf8');
      buffer = buffer.subarray(end + 2);
      if (!startLiteral(line)) run(line);
    }
  });

  /** A line ending in `{n}` or `{n+}` carries n bytes of literal next. */
  function startLiteral(line: string): boolean {
    const open = line.lastIndexOf('{');
    if (open === -1 || !line.endsWith('}')) return false;
    const spec = line.slice(open + 1, -1);
    const plus = spec.endsWith('+');
    const need = Number(plus ? spec.slice(0, -1) : spec);
    if (!Number.isInteger(need) || need > MAX_COMMAND_BYTES) return false;
    pending = { line: line.slice(0, open), need };
    if (!plus) send('+ Ready\r\n');
    return true;
  }
}

/** The Message-ID header of a stored message, as written. */
function messageIdOf(message: Stored): string {
  return (
    /^Message-ID:\s*(.*)$/im.exec(message.raw.toString('utf8'))?.[1]?.trim() ??
    ''
  );
}

/** UID SEARCH: ALL, `UID <set>`, or `HEADER Message-ID <value>`. */
function search(folder: Folder, criteria: string[]): number[] {
  const all = folder.messages.map((message) => message.uid);
  const [kind = 'ALL', ...rest] = criteria;
  switch (kind.toUpperCase()) {
    case 'UID':
      return inSet(rest[0] ?? '', all);
    case 'HEADER':
      return rest[0]?.toUpperCase() === 'MESSAGE-ID'
        ? folder.messages
            .filter((message) => messageIdOf(message) === (rest[1] ?? ''))
            .map((message) => message.uid)
        : [];
    default:
      return all;
  }
}

/** UID MOVE: takes messages out of the open folder into another. */
function move(
  { tag, send, mailbox }: Command,
  from: Folder,
  set: string,
  to: string,
): void {
  const target = folderNamed(mailbox, to);
  if (!target || target === from) {
    send(`${tag} NO [TRYCREATE] No such folder\r\n`);
    return;
  }
  const moving = inSet(
    set,
    from.messages.map((message) => message.uid),
  );
  const newUids: number[] = [];
  for (const uid of moving) {
    const at = from.messages.findIndex((message) => message.uid === uid);
    const [message] = from.messages.splice(at, 1);
    if (!message) continue;
    const moved = { ...message, uid: target.nextUid++ };
    target.messages.push(moved);
    newUids.push(moved.uid);
    send(`* ${at + 1} EXPUNGE\r\n`);
  }
  const copyUid = mailbox.capabilities.includes('UIDPLUS')
    ? `* OK [COPYUID ${target.uidValidity} ${moving.join(',')} ${newUids.join(',')}] Moved\r\n`
    : '';
  // Before the tagged answer, as most servers send it.
  send(`${copyUid}${tag} OK Move done\r\n`);
}

/** UID STORE <set> +FLAGS or -FLAGS, for \Seen only. */
function store(
  { tag, send }: Command,
  folder: Folder,
  set: string,
  [change = '', ...flags]: string[],
): void {
  const seen = flags.join(' ').includes('\\Seen');
  const silent = change.toUpperCase().endsWith('.SILENT');
  for (const uid of inSet(
    set,
    folder.messages.map((message) => message.uid),
  )) {
    const message = folder.messages.find((stored) => stored.uid === uid);
    if (!message) continue;
    if (seen) message.seen = change.startsWith('+');
    if (!silent)
      send(
        `* ${folder.messages.indexOf(message) + 1} FETCH (UID ${uid} FLAGS (${message.seen ? '\\Seen' : ''}))\r\n`,
      );
  }
  send(`${tag} OK Store done\r\n`);
}

function uidCommand(command: Command): void {
  const { tag, args, send, session } = command;
  const [sub = '', set = '', ...items] = args;
  const folder = session.selected;
  if (!folder) {
    send(`${tag} BAD Open a folder first\r\n`);
    return;
  }
  const name = sub.toUpperCase();
  if (name === 'SEARCH') {
    const found = search(folder, [set, ...items].filter(Boolean));
    send(
      `* SEARCH${found.map((uid) => ` ${uid}`).join('')}\r\n${tag} OK Search done\r\n`,
    );
    return;
  }
  if ((name === 'MOVE' || name === 'STORE') && session.readOnly) {
    send(`${tag} NO [READ-ONLY] The folder is open read-only\r\n`);
    return;
  }
  if (name === 'MOVE') return move(command, folder, set, items[0] ?? '');
  if (name === 'STORE') return store(command, folder, set, items);
  if (name !== 'FETCH') {
    send(`${tag} BAD Not supported by the stand-in\r\n`);
    return;
  }
  const query = items.join(' ').toUpperCase();
  const all = folder.messages.map((message) => message.uid);
  for (const uid of inSet(set, all)) {
    const message = folder.messages.find((stored) => stored.uid === uid);
    if (message)
      for (const part of fetchParts(
        message,
        folder.messages.indexOf(message) + 1,
        query,
      ))
        send(part);
  }
  send(`${tag} OK Fetch done\r\n`);
}

/** One message's FETCH answer, with the items `query` asks for. */
function fetchParts(
  message: Stored,
  seq: number,
  query: string,
): (string | Buffer)[] {
  const fields = /HEADER\.FIELDS \(([^)]*)\)/.exec(query)?.[1];
  const range = /BODY\.PEEK\[\]<(\d+)\.(\d+)>/.exec(query);
  const parts: (string | Buffer)[] = [`* ${seq} FETCH (UID ${message.uid}`];
  if (query.includes('FLAGS'))
    parts.push(` FLAGS (${message.seen ? '\\Seen' : ''})`);
  if (query.includes('INTERNALDATE'))
    parts.push(` INTERNALDATE "${imapDate(message.internalDate)}"`);
  if (fields) {
    const names = new Set(fields.toLowerCase().split(' ').filter(Boolean));
    const block = headerFields(message.raw, names);
    parts.push(` BODY[HEADER.FIELDS (${fields})] {${block.length}}\r\n`, block);
  }
  if (range || query.includes('BODY.PEEK[]')) {
    const start = Number(range?.[1] ?? 0);
    const length = Number(range?.[2] ?? message.raw.length);
    const slice = message.raw.subarray(start, start + length);
    parts.push(
      ` BODY[]${range ? `<${start}>` : ''} {${slice.length}}\r\n`,
      slice,
    );
  }
  parts.push(')\r\n');
  return parts;
}
