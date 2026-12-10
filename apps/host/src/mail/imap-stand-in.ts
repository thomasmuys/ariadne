import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in IMAP server for tests and end-to-end runs: one user, one
 * inbox, plain text on loopback. It speaks just enough IMAP4rev1 for
 * imapflow to sign in, open the inbox read-only, search it and fetch
 * headers and sources. Never point it at anything but this computer.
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
  remove(uid: number): void;
  /** Starts the inbox over under a new UIDVALIDITY, as servers rarely do. */
  renumber(): void;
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
}

interface Stored {
  uid: number;
  raw: Buffer;
  seen: boolean;
  internalDate: Date;
}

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
  let uidValidity = 1;
  let nextUid = 1;
  let logins = 0;
  const inbox: Stored[] = [];
  const add = (message: StandInMessage) => {
    const uid = nextUid++;
    inbox.push({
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
      inbox: () => inbox,
      uidValidity: () => uidValidity,
      nextUid: () => nextUid,
    });
  });
  server.on('error', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, '127.0.0.1', resolve),
  );
  return {
    port: (server.address() as AddressInfo).port,
    add,
    remove(uid) {
      const index = inbox.findIndex((message) => message.uid === uid);
      if (index !== -1) inbox.splice(index, 1);
    },
    renumber() {
      uidValidity += 1;
      for (const message of inbox) message.uid = nextUid++;
    },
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
  inbox(): Stored[];
  uidValidity(): number;
  nextUid(): number;
}

interface Command {
  tag: string;
  command: string;
  args: string[];
  mailbox: Mailbox;
  send: (text: string | Buffer) => void;
  session: { signedIn: boolean; end(): void };
}

const CAPABILITIES = 'IMAP4rev1 LITERAL+ SASL-IR AUTH=XOAUTH2';

/** Commands that work before signing in. */
const OPEN_COMMANDS = new Set([
  'CAPABILITY',
  'NOOP',
  'LOGOUT',
  'LOGIN',
  'AUTHENTICATE',
]);

function signedIn({ tag, send, session }: Command, ok: boolean): void {
  session.signedIn = ok;
  send(
    ok
      ? `${tag} OK [CAPABILITY ${CAPABILITIES}] Signed in\r\n`
      : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`,
  );
}

const COMMANDS: Record<string, (command: Command) => void> = {
  CAPABILITY: ({ tag, send }) =>
    send(`* CAPABILITY ${CAPABILITIES}\r\n${tag} OK done\r\n`),
  NOOP: ({ tag, send }) => send(`${tag} OK done\r\n`),
  CLOSE: ({ tag, send }) => send(`${tag} OK done\r\n`),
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
  // `LIST "" ""` asks for the delimiter; anything else finds the inbox.
  LIST: ({ tag, args, send }) =>
    send(
      `${
        args[1] === ''
          ? '* LIST (\\Noselect) "/" ""'
          : '* LIST (\\HasNoChildren) "/" INBOX'
      }\r\n${tag} OK done\r\n`,
    ),
  SELECT: (command) => open(command),
  EXAMINE: (command) => open(command),
  UID: ({ tag, args, mailbox, send }) => uidCommand(tag, args, mailbox, send),
};

function open({ tag, command, mailbox, send }: Command): void {
  send(
    `* FLAGS (\\Seen)\r\n* ${mailbox.inbox().length} EXISTS\r\n* 0 RECENT\r\n` +
      `* OK [UIDVALIDITY ${mailbox.uidValidity()}] UIDs valid\r\n` +
      `* OK [UIDNEXT ${mailbox.nextUid()}] Predicted next UID\r\n` +
      `${tag} OK ${command === 'EXAMINE' ? '[READ-ONLY]' : '[READ-WRITE]'} Opened\r\n`,
  );
}

/** Serves one connection: reads lines (and literals) and answers each command. */
function serve(socket: Socket, mailbox: Mailbox): void {
  let buffer = Buffer.alloc(0);
  let pending: { line: string; need: number } | undefined;
  const send = (text: string | Buffer) => {
    if (!socket.destroyed) socket.write(text);
  };
  send(`* OK [CAPABILITY ${CAPABILITIES}] Stand-in ready\r\n`);

  const session = { signedIn: false, end: () => socket.end() };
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

function uidCommand(
  tag: string,
  [sub = '', set = '', ...items]: string[],
  mailbox: Mailbox,
  send: (text: string | Buffer) => void,
): void {
  const inbox = mailbox.inbox();
  const all = inbox.map((message) => message.uid);
  if (sub.toUpperCase() === 'SEARCH') {
    send(
      `* SEARCH${all.map((uid) => ` ${uid}`).join('')}\r\n${tag} OK Search done\r\n`,
    );
    return;
  }
  if (sub.toUpperCase() !== 'FETCH') {
    send(`${tag} BAD Not supported by the stand-in\r\n`);
    return;
  }
  const query = items.join(' ').toUpperCase();
  for (const uid of inSet(set, all)) {
    const message = inbox.find((stored) => stored.uid === uid);
    if (message)
      for (const part of fetchParts(message, inbox.indexOf(message) + 1, query))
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
