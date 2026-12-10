import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession, type OpenMailSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailMoves } from './moves.ts';
import { mergeSeen } from './store.ts';

const USER = 'me@example.com';
const PASSWORD = 'app password';

const raw = (subject: string, day: number) =>
  `From: Ann <ann@example.com>\nTo: ${USER}\nSubject: ${subject}\nDate: ${day} Dec 2026 09:00:00 +0000\n\nHello\n`;

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
/** Runs inside the next check, after the inbox is listed. */
let duringCheck: (() => Promise<void>) | undefined;

/** The real IMAP session, with a hook just before it fetches read flags. */
const open: OpenMailSession = async (login) => {
  const session = await openImapSession(login);
  return Object.assign(Object.create(session) as typeof session, {
    seen: async (uids: number[]) => {
      const hook = duringCheck;
      duringCheck = undefined;
      await hook?.();
      return session.seen(uids);
    },
  });
};

const seenBySubject = () =>
  Object.fromEntries(mail.list().map((m) => [m.subject, m.seen]));

const idOf = (subject: string): number => {
  const found = mail.list().find((m) => m.subject === subject);
  if (!found) throw new Error(`no message ${subject}`);
  return found.id;
};

beforeEach(async () => {
  database = openDatabase(':memory:');
  duringCheck = undefined;
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw: raw('Unread', 8) }, { raw: raw('Read', 9), seen: true }],
  });
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open,
    send: () => Promise.resolve(),
    changed: () => undefined,
  });
  await mail.connect({
    account: {
      host: '127.0.0.1',
      port: server.port,
      user: USER,
      smtp: null,
      signIn: 'password',
    },
    secret: PASSWORD,
  });
});

afterEach(async () => {
  await mail.close();
  await server.close();
  database.close();
});

describe('read state from the server', () => {
  it('takes a read or an unread from another mail app at the next check', async () => {
    expect(mail.status().unread).toBe(1);
    server.setSeen(1, true);
    server.setSeen(2, false);
    const status = await mail.sync();
    expect(seenBySubject()).toEqual({ Unread: true, Read: false });
    expect(status.unread).toBe(1);
    server.setSeen(2, true);
    expect((await mail.sync()).unread).toBe(0);
  });

  it('keeps a message read in Ariadne while the server still says unread', async () => {
    await mail.get(idOf('Unread'));
    await mail.sync();
    expect(seenBySubject()).toEqual({ Unread: true, Read: true });
    expect(server.messages()[0]?.seen).toBe(false);
  });

  it('keeps a message marked unread in Ariadne through later checks', async () => {
    const moves = new MailMoves({ db: database.db, mail });
    await moves.markUnread(idOf('Read'));
    await mail.sync();
    expect(seenBySubject().Read).toBe(false);
    server.setSeen(2, true);
    await mail.sync();
    expect(seenBySubject().Read).toBe(true);
  });

  it('never marks unread a message opened while the check runs', async () => {
    const id = idOf('Read');
    // Opened once, so its body is kept and opening again needs no server.
    await mail.get(id);
    server.setSeen(2, false);
    duringCheck = async () => {
      await mail.get(id);
    };
    await mail.sync();
    expect(duringCheck).toBeUndefined();
    expect(seenBySubject().Read).toBe(true);
    // The server's change is noted, so the next check doesn't undo it either.
    await mail.sync();
    expect(seenBySubject().Read).toBe(true);
  });

  it('only turns read the messages kept from before it took flags', async () => {
    await mail.get(idOf('Unread'));
    database.db.$client
      .prepare('UPDATE mail_messages SET server_seen = NULL')
      .run();
    server.setSeen(2, false);
    server.setSeen(1, false);
    await mail.sync();
    expect(seenBySubject()).toEqual({ Unread: true, Read: true });
    server.setSeen(2, true);
    server.setSeen(1, true);
    server.add({ raw: raw('New', 10) });
    await mail.sync();
    server.setSeen(1, false);
    await mail.sync();
    expect(seenBySubject()).toEqual({ Unread: false, Read: true, New: false });
  });
});

describe('mergeSeen', () => {
  it('takes only what changed on the server', () => {
    const cases: [boolean, boolean | null, boolean, boolean, boolean][] = [
      // seen here, server at last check, server now, touched → seen after
      [true, false, false, false, true],
      [false, true, true, false, false],
      [false, false, true, false, true],
      [true, true, false, false, false],
      [true, true, false, true, true],
      [false, null, true, false, true],
      [true, null, false, false, true],
      [false, null, false, false, false],
    ];
    for (const [seen, serverSeen, server, touched, after] of cases) {
      const merged = mergeSeen({ seen, serverSeen }, server, touched);
      expect(merged).toEqual({ seen: after, serverSeen: server });
    }
  });
});
