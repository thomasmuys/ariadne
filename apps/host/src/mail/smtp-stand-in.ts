import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { xoauth2Login } from './imap-stand-in.ts';

/**
 * A stand-in SMTP server for tests and end-to-end runs: one user, plain
 * text on loopback. It speaks just enough SMTP for nodemailer to sign in
 * with AUTH PLAIN, LOGIN or XOAUTH2 and hand over messages, which it keeps instead
 * of delivering. Never point it at anything but this computer.
 */

export interface ReceivedMail {
  from: string;
  to: string[];
  /** The whole message as sent, CRLF line ends. */
  raw: string;
}

export interface SmtpStandIn {
  port: number;
  /** The messages it took, in order. */
  readonly received: ReceivedMail[];
  close(): Promise<void>;
}

export interface SmtpStandInOptions {
  user: string;
  /** The password PLAIN and LOGIN take, and the access token XOAUTH2 takes. */
  password: string;
  port?: number;
}

/** Largest line or message it reads; a client past it is dropped. */
const MAX_BYTES = 1_000_000;

interface Transaction {
  from: string | undefined;
  to: string[];
}

/** The address in `MAIL FROM:<a@b>` or `RCPT TO:<a@b>`. */
function pathOf(line: string): string {
  const open = line.indexOf('<');
  const close = line.indexOf('>', open);
  return open === -1 || close === -1 ? '' : line.slice(open + 1, close);
}

function decode(base64: string): string {
  return Buffer.from(base64, 'base64').toString('utf8');
}

export async function startSmtpStandIn(
  options: SmtpStandInOptions,
): Promise<SmtpStandIn> {
  const received: ReceivedMail[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    serve(socket, options, received);
  });
  server.on('error', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, '127.0.0.1', resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    port,
    received,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function serve(
  socket: Socket,
  { user, password }: SmtpStandInOptions,
  received: ReceivedMail[],
): void {
  const say = (line: string) => socket.write(`${line}\r\n`);
  let buffer = '';
  let signedIn = false;
  /** What the next line answers: a command, AUTH LOGIN's steps, or data. */
  let waiting: 'command' | 'login-user' | 'login-pass' | 'plain' | 'data' =
    'command';
  let loginUser = '';
  let mail: Transaction = { from: undefined, to: [] };
  let data: string[] = [];
  let dataBytes = 0;

  const auth = (name: string, pass: string) => {
    signedIn = name === user && pass === password;
    say(signedIn ? '235 2.7.0 Signed in' : '535 5.7.8 Wrong user or password');
    waiting = 'command';
  };
  const plain = (base64: string) => {
    const [, name = '', pass = ''] = decode(base64).split('\0');
    auth(name, pass);
  };

  const authCommand = (line: string) => {
    const [, kind = '', initial] = line.split(' ');
    if (kind.toUpperCase() === 'PLAIN' && initial) plain(initial);
    else if (kind.toUpperCase() === 'PLAIN') {
      waiting = 'plain';
      say('334 ');
    } else if (kind.toUpperCase() === 'XOAUTH2' && initial) {
      const login = xoauth2Login(initial);
      auth(login.user, login.token);
    } else if (kind.toUpperCase() === 'LOGIN') {
      waiting = 'login-user';
      say(`334 ${Buffer.from('Username:').toString('base64')}`);
    } else say('504 5.5.4 Unknown AUTH');
  };

  const verbs: Record<string, (line: string) => void> = {
    EHLO: () => {
      say('250-stand-in');
      say('250-AUTH PLAIN LOGIN XOAUTH2');
      say('250 8BITMIME');
    },
    AUTH: authCommand,
    MAIL: (line) => {
      if (!signedIn) return say('530 5.7.0 Sign in first');
      mail = { from: pathOf(line), to: [] };
      return say('250 2.1.0 OK');
    },
    RCPT: (line) => {
      if (mail.from === undefined) return say('503 5.5.1 MAIL first');
      mail.to.push(pathOf(line));
      return say('250 2.1.5 OK');
    },
    DATA: () => {
      if (mail.to.length === 0) return say('503 5.5.1 RCPT first');
      waiting = 'data';
      data = [];
      dataBytes = 0;
      return say('354 End with <CRLF>.<CRLF>');
    },
    RSET: () => {
      mail = { from: undefined, to: [] };
      say('250 2.0.0 OK');
    },
    NOOP: () => say('250 2.0.0 OK'),
    QUIT: () => {
      say('221 2.0.0 Bye');
      socket.end();
    },
  };
  verbs['HELO'] = verbs['EHLO'] ?? (() => undefined);

  const command = (line: string) => {
    const verb = line.split(' ', 1)[0]?.toUpperCase() ?? '';
    const run = Object.hasOwn(verbs, verb) ? verbs[verb] : undefined;
    if (run) run(line);
    else say('502 5.5.2 Not implemented');
  };

  const line = (text: string) => {
    if (waiting === 'data') {
      if (text !== '.') {
        dataBytes += text.length;
        if (dataBytes > MAX_BYTES) socket.destroy();
        else data.push(text.startsWith('..') ? text.slice(1) : text);
        return;
      }
      received.push({
        from: mail.from ?? '',
        to: mail.to,
        raw: `${data.join('\r\n')}\r\n`,
      });
      mail = { from: undefined, to: [] };
      waiting = 'command';
      say('250 2.0.0 Queued');
    } else if (waiting === 'plain') plain(text);
    else if (waiting === 'login-user') {
      loginUser = decode(text);
      waiting = 'login-pass';
      say(`334 ${Buffer.from('Password:').toString('base64')}`);
    } else if (waiting === 'login-pass') auth(loginUser, decode(text));
    else command(text);
  };

  say('220 stand-in ESMTP');
  socket.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    if (buffer.length > MAX_BYTES) {
      socket.destroy();
      return;
    }
    let end = buffer.indexOf('\r\n');
    while (end !== -1) {
      line(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\r\n');
    }
  });
}
