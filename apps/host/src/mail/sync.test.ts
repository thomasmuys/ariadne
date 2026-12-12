import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession, type OpenMailSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';

const USER = 'me@example.com';
const PASSWORD = 'app password';

const raw = (subject: string, day: number) =>
  `From: Ann <ann@example.com>\nTo: ${USER}\nSubject: ${subject}\nDate: ${day} Dec 2026 09:00:00 +0000\n\nHello\n`;

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
/** Pause one write or check while a user changes the read state. */
let duringStore: (() => Promise<void>) | undefined;
let duringCheck: (() => Promise<void>) | undefined;

/** The real IMAP session, with hooks just before it writes or fetches flags. */
const open: OpenMailSession = async (login) => {
  const session = await openImapSession(login);
  return Object.assign(Object.create(session) as typeof session, {
    setSeen: async (
      box: string,
      validity: string,
      uids: number[],
      seen: boolean,
    ) => {
      const hook = duringStore;
      duringStore = undefined;
      await hook?.();
      await session.setSeen(box, validity, uids, seen);
    },
    seen: async (box: string, uids: number[]) => {
      const hook = duringCheck;
      duringCheck = undefined;
      await hook?.();
      return session.seen(box, uids);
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

function makeMail(): Mail {
  return new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open,
    changed: () => undefined,
  });
}

beforeEach(async () => {
  database = openDatabase(':memory:');
  duringCheck = undefined;
  duringStore = undefined;
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw: raw('Unread', 8) }, { raw: raw('Read', 9), seen: true }],
  });
  mail = makeMail();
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

  it('marks an opened message read on the server and follows a later change', async () => {
    await mail.get(idOf('Unread'));
    await mail.sync();
    expect(seenBySubject()).toEqual({ Unread: true, Read: true });
    expect(server.messages()[0]?.seen).toBe(true);
    server.setSeen(1, false);
    await mail.sync();
    expect(seenBySubject().Unread).toBe(false);
  });

  it('keeps a message marked unread in Ariadne through later checks', async () => {
    mail.markConversation(idOf('Read'), false);
    await mail.sync();
    expect(seenBySubject().Read).toBe(false);
    server.setSeen(2, true);
    await mail.sync();
    expect(seenBySubject().Read).toBe(true);
  });

  it('never marks unread a message opened while the check runs', async () => {
    const id = idOf('Unread');
    duringCheck = async () => {
      await mail.get(id);
    };
    await mail.sync();
    expect(duringCheck).toBeUndefined();
    expect(seenBySubject().Unread).toBe(true);
    // The server's change is noted, so the next check doesn't undo it either.
    await mail.sync();
    expect(seenBySubject().Unread).toBe(true);
  });

  it('keeps the latest local choice while STORE is stalled and still loads the body', async () => {
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    duringStore = () => {
      started.resolve();
      return resume.promise;
    };
    const id = idOf('Unread');
    mail.conversation(id);
    await started.promise;
    try {
      mail.markConversation(id, false);
      expect((await mail.get(id, true)).text).toContain('Hello');
      expect(seenBySubject().Unread).toBe(false);
    } finally {
      resume.resolve();
    }
    await mail.sync();
    expect(server.stores).toHaveLength(2);
    expect(server.messages()[0]?.seen).toBe(false);
  });

  it('retries refused changes in both directions after a restart', async () => {
    server.refuseStores = true;
    mail.conversation(idOf('Unread'));
    mail.markConversation(idOf('Read'), false);
    expect(seenBySubject()).toEqual({ Unread: true, Read: false });
    expect((await mail.sync()).readChangesWaiting).toBe(true);
    expect(server.messages().map((m) => m.seen)).toEqual([false, true]);
    expect(seenBySubject()).toEqual({ Unread: true, Read: false });
    await mail.close();
    mail = makeMail();
    expect(seenBySubject()).toEqual({ Unread: true, Read: false });
    server.refuseStores = false;
    mail.unlock(PASSWORD);
    expect((await mail.sync()).readChangesWaiting).toBeUndefined();
    expect(server.messages().map((m) => m.seen)).toEqual([true, false]);
  });

  it('never sends a pending change to a renumbered inbox', async () => {
    await mail.close();
    mail = makeMail();
    mail.conversation(idOf('Unread'));
    server.renumber();
    mail.unlock(PASSWORD);
    await mail.sync();
    expect(server.stores).toEqual([]);
    expect(seenBySubject().Unread).toBe(false);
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

  it('writes nothing when a read conversation is opened again', async () => {
    const id = idOf('Read');
    mail.markConversation(id, true);
    await mail.sync();
    // Another app marks it unread; opening it again here must not undo that.
    server.setSeen(2, false);
    const stores = server.stores.length;
    mail.conversation(id);
    await mail.sync();
    expect(server.stores.length).toBe(stores);
    expect(server.messages()[1]?.seen).toBe(false);
  });

  it('keeps the message unread when its body cannot be fetched', async () => {
    const id = idOf('Unread');
    server.remove(1);
    await expect(mail.get(id)).rejects.toBeDefined();
    expect(seenBySubject().Unread).toBe(false);
  });

  it('moves the unread count for a message kept from before it took flags', async () => {
    database.db.$client
      .prepare('UPDATE mail_messages SET server_seen = NULL')
      .run();
    const before = mail.status().unread;
    await mail.get(idOf('Unread'));
    await mail.sync();
    expect(mail.status().unread).toBe((before ?? 0) - 1);
  });
});
