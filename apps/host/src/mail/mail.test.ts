import {
  PAGE_CONTENT_FIELD,
  type MailSignIn,
  type MailStatus,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession, transport } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailOutbox } from './outbox.ts';
import { sendWithSmtp } from './smtp.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';
import { MAX_MAIL_MESSAGES, MAX_MAIL_SOURCE_BYTES } from '@ariadne/contracts';

const USER = 'me@example.com';
const PASSWORD = 'app pass "word" 1';

function raw({
  from = 'Ann Lee <ann@example.com>',
  subject,
  date,
  body = 'Hello there',
  type = 'text/plain',
  messageId,
}: {
  from?: string;
  subject: string;
  date: string;
  body?: string;
  type?: string;
  messageId?: string;
}): string {
  const id = messageId ? `Message-ID: ${messageId}\n` : '';
  return `From: ${from}\nTo: ${USER}\nSubject: ${subject}\nDate: ${date}\n${id}Content-Type: ${type}; charset=utf-8\n\n${body}\n`;
}

let database: OpenedDatabase;
let server: ImapStandIn;
let smtp: SmtpStandIn;
let tasks: TaskStore;
let statuses: MailStatus[];
let mail: Mail;

function makeMail(): Mail {
  return new Mail({
    db: database.db,
    tasks,
    open: openImapSession,
    changed: (status) => statuses.push(status),
  });
}

const login = (secret = PASSWORD, signIn: MailSignIn = 'password') => ({
  account: {
    host: '127.0.0.1',
    port: server.port,
    user: USER,
    smtp: { host: '127.0.0.1', port: smtp.port },
    signIn,
  },
  secret,
});

beforeEach(async () => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  statuses = [];
  smtp = await startSmtpStandIn({ user: USER, password: PASSWORD });
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [
      {
        raw: raw({
          subject: 'Older',
          date: 'Mon, 07 Dec 2026 09:00:00 +0000',
          messageId: '<older.1@example.com>',
        }),
      },
      {
        raw: raw({
          from: '=?UTF-8?Q?Ren=C3=A9e?= <renee@example.com>',
          subject: '=?UTF-8?B?SMOpbGxv?= today',
          date: 'Thu, 10 Dec 2026 08:30:00 +0000',
          type: 'text/html',
          body: '<p onclick="x()">Hi <img src="https://track.example/p.gif"></p><script>steal()</script>',
        }),
        seen: true,
      },
    ],
  });
  mail = makeMail();
});

afterEach(async () => {
  await mail.close();
  await server.close();
  await smtp.close();
  database.close();
});

describe('Mail', () => {
  it('starts with no account', () => {
    expect(mail.status()).toEqual({
      account: null,
      state: 'none',
      syncedAt: null,
      unread: 0,
    });
    expect(mail.list()).toEqual([]);
  });

  it('connects, then lists the inbox newest first with decoded headers', async () => {
    const status = await mail.connect(login());
    expect(status).toMatchObject({
      account: {
        host: '127.0.0.1',
        port: server.port,
        user: USER,
        smtp: { host: '127.0.0.1', port: smtp.port },
      },
      state: 'ready',
    });
    expect(status.syncedAt).not.toBeNull();
    expect(mail.list()).toMatchObject([
      {
        from: { name: 'Renée', address: 'renee@example.com' },
        subject: 'Héllo today',
        date: '2026-12-10T08:30:00.000Z',
        seen: true,
      },
      {
        from: { name: 'Ann Lee', address: 'ann@example.com' },
        subject: 'Older',
        seen: false,
      },
    ]);
    expect(statuses.map((s) => s.state)).toEqual(['syncing', 'ready']);
  });

  it('keeps Message-IDs, reading them once for messages kept from before', async () => {
    await mail.connect(login());
    const ids = () => mail.list().map((m) => [m.subject, m.messageId]);
    expect(ids()).toEqual([
      ['Héllo today', null],
      ['Older', '<older.1@example.com>'],
    ]);
    expect(mail.subjectOf('<older.1@example.com>')).toBe('Older');
    expect(mail.subjectOf('<other@example.com>')).toBeUndefined();

    // Messages stored before links had no Message-ID; the next check reads
    // it and keeps everything else about the message.
    database.db.$client
      .prepare("UPDATE mail_messages SET message_id = NULL, triage = 'fyi'")
      .run();
    await mail.sync();
    expect(ids()).toEqual([
      ['Héllo today', null],
      ['Older', '<older.1@example.com>'],
    ]);
    expect(mail.list().map((m) => m.triage)).toEqual(['fyi', 'fyi']);
    expect(
      database.db.$client
        .prepare(
          'SELECT count(*) AS n FROM mail_messages WHERE message_id IS NULL',
        )
        .get(),
    ).toEqual({ n: 0 });
  });

  it('refuses a wrong password and keeps nothing', async () => {
    await expect(mail.connect(login('wrong'))).rejects.toThrow(
      /refused the user name or app password/,
    );
    expect(mail.status().state).toBe('none');
  });

  it('never stores the password in the workspace', async () => {
    await mail.connect(login());
    const dump = database.db.$client
      .prepare(
        "SELECT group_concat(quote(host) || quote(user) || coalesce(uid_validity, '')) AS all_text FROM mail_accounts",
      )
      .get() as { all_text: string };
    expect(dump.all_text).not.toContain('pass');
    const file = database.db.$client.serialize().toString('latin1');
    expect(file).not.toContain(PASSWORD);
  });

  it('picks up new mail and drops deleted mail on the next check', async () => {
    await mail.connect(login());
    server.add({
      raw: raw({ subject: 'Newest', date: 'Thu, 10 Dec 2026 10:00:00 +0000' }),
    });
    server.remove(1);
    await mail.sync();
    expect(mail.list().map((m) => m.subject)).toEqual([
      'Newest',
      'Héllo today',
    ]);
  });

  it('searches what the inbox holds now, after each change', async () => {
    await mail.connect(login());
    const found = (query: string) =>
      mail.search({ query, limit: 5 }).map((hit) => [hit.subject, hit.seen]);
    expect(found('newest')).toEqual([]);
    server.add({
      raw: raw({ subject: 'Newest', date: 'Thu, 10 Dec 2026 10:00:00 +0000' }),
    });
    await mail.sync();
    expect(found('newest')).toEqual([['Newest', false]]);
    const newest = mail.list()[0];
    if (newest?.subject !== 'Newest') throw new Error('no new message');
    await mail.get(newest.id);
    expect(found('newest')).toEqual([['Newest', true]]);
    expect(found('older')).not.toEqual([]);
    server.remove(1);
    await mail.sync();
    expect(found('older')).toEqual([]);
  });

  it('starts over when the inbox gets a new UIDVALIDITY', async () => {
    await mail.connect(login());
    const before = mail.list().map((m) => m.id);
    server.renumber();
    await mail.sync();
    const after = mail.list();
    expect(after.map((m) => m.subject)).toEqual(['Héllo today', 'Older']);
    expect(after.some((m) => before.includes(m.id))).toBe(false);
  });

  it('opens a message as safe HTML and text, and marks it seen', async () => {
    await mail.connect(login());
    const older = mail.list()[1];
    const newer = mail.list()[0];
    if (!older || !newer) throw new Error('no messages');
    const opened = await mail.get(newer.id);
    expect(opened).toMatchObject({
      subject: 'Héllo today',
      to: USER,
      html: '<p>Hi <img src="https://track.example/p.gif" /></p>\n',
      remoteImages: true,
      truncated: false,
      attachments: [],
    });
    expect(opened.text).toContain('Hi');
    const text = await mail.get(older.id);
    expect(text).toMatchObject({
      html: null,
      text: 'Hello there\n',
      seen: true,
    });
    expect(mail.list()[1]?.seen).toBe(true);
    expect(statuses.at(-1)?.state).toBe('ready');
  });

  it('counts unread mail, one less once a message is opened', async () => {
    await mail.connect(login());
    expect(mail.status().unread).toBe(1);
    const older = mail.list()[1];
    if (!older) throw new Error('no message');
    statuses.length = 0;
    await mail.get(older.id);
    expect(statuses.at(-1)?.unread).toBe(0);
  });

  it('finds messages by sender and subject, and by text once opened', async () => {
    await mail.connect(login());
    expect(
      mail.search({ query: 'ann', limit: 5 }).map((hit) => hit.subject),
    ).toEqual(['Older']);
    expect(
      mail.search({ query: 'hél', limit: 5 }).map((hit) => hit.subject),
    ).toEqual(['Héllo today']);
    expect(mail.search({ query: 'there', limit: 5 })).toEqual([]);
    const older = mail.list()[1];
    if (!older) throw new Error('no message');
    await mail.get(older.id);
    expect(mail.search({ query: 'there', limit: 5 })).toMatchObject([
      { subject: 'Older', snippet: 'Ann Lee: Hello \u0002there\u0003' },
    ]);
  });

  it('turns a message into a task with its sender and text', async () => {
    await mail.connect(login());
    const older = mail.list()[1];
    if (!older) throw new Error('no message');
    const { taskId, key } = await mail.makeTask(older.id);
    const task = tasks.list().find((t) => t.id === taskId);
    expect(task).toMatchObject({ title: 'Older', key, status: 'todo' });
    const description = tasks.readDescription(taskId, (doc) =>
      doc.getXmlFragment(PAGE_CONTENT_FIELD).toJSON(),
    );
    expect(description).toContain(
      'Mail from Ann Lee <ann@example.com>, 2026-12-07',
    );
    expect(description).toContain('Hello there');
  });

  it('waits for the password after a restart, then checks the mail', async () => {
    await mail.connect(login());
    await mail.close();
    mail = makeMail();
    expect(mail.status().state).toBe('locked');
    expect(mail.list()).toHaveLength(2);
    expect(mail.unlock(PASSWORD).state).toBe('syncing');
    await mail.sync();
    expect(mail.status().state).toBe('ready');
  });

  it('says what went wrong when the server is gone', async () => {
    await mail.connect(login());
    await server.close();
    const status = await mail.sync();
    expect(status.state).toBe('error');
    expect(status.error).toMatch(/refused the connection|could not reach/);
  });

  it('forgets the account, its messages and its password', async () => {
    await mail.connect(login());
    expect(mail.disconnect()).toEqual({
      account: null,
      state: 'none',
      syncedAt: null,
      unread: 0,
    });
    expect(mail.list()).toEqual([]);
    expect(() => mail.unlock(PASSWORD)).toThrow(/No mail account/);
  });

  it('keeps a disconnect that comes while signing in', async () => {
    const connecting = mail.connect(login());
    mail.disconnect();
    await expect(connecting).rejects.toThrow(/changed/);
    expect(mail.status().state).toBe('none');
    expect(mail.list()).toEqual([]);
  });

  it('keeps only the newest messages, by UID', async () => {
    for (let n = 0; n < MAX_MAIL_MESSAGES + 5; n += 1)
      server.add({
        raw: raw({
          subject: `Bulk ${n}`,
          date: 'Wed, 09 Dec 2026 10:00:00 +0000',
        }),
      });
    await mail.connect(login());
    const subjects = mail.list().map((m) => m.subject);
    expect(subjects).toHaveLength(MAX_MAIL_MESSAGES);
    expect(subjects).toContain(`Bulk ${MAX_MAIL_MESSAGES + 4}`);
    expect(subjects).not.toContain('Older');
  });

  it('never dates a message later than the server got it', async () => {
    server.add({
      raw: raw({
        subject: 'From the future',
        date: 'Fri, 01 Jan 2100 00:00:00 +0000',
      }),
      internalDate: new Date('2026-12-10T07:00:00.000Z'),
    });
    await mail.connect(login());
    expect(mail.list().find((m) => m.subject === 'From the future')?.date).toBe(
      '2026-12-10T07:00:00.000Z',
    );
  });

  it('says when a message was too large to fetch in full', async () => {
    const id = server.add({
      raw: raw({
        subject: 'Huge',
        date: 'Thu, 10 Dec 2026 09:00:00 +0000',
        body: 'x'.repeat(MAX_MAIL_SOURCE_BYTES + 10),
      }),
    });
    await mail.connect(login());
    const huge = mail.list().find((m) => m.subject === 'Huge');
    expect(id).toBeGreaterThan(0);
    if (!huge) throw new Error('no message');
    expect((await mail.get(huge.id)).truncated).toBe(true);
  });
});

describe('opening for triage', () => {
  it('opens a message without marking it seen', async () => {
    await mail.connect(login());
    const unread = mail.list().find((m) => !m.seen);
    if (!unread) throw new Error('no message');
    const opened = await mail.open(unread.id);
    expect(opened.body.text).toContain('Hello there');
    expect(mail.list().find((m) => m.id === unread.id)?.seen).toBe(false);
  });
});

// The stand-ins take PASSWORD as the access token XOAUTH2 carries.
describe('Mail with a Microsoft account', () => {
  it('signs in and sends with the access token', async () => {
    const status = await mail.connect(login(PASSWORD, 'microsoft'));
    expect(status).toMatchObject({
      account: { signIn: 'microsoft' },
      state: 'ready',
    });
    const outbox = new MailOutbox({
      db: database.db,
      mail,
      send: sendWithSmtp,
      files: () => Promise.resolve([]),
    });
    await outbox.sendNew({
      to: ['ann@example.com'],
      cc: [],
      bcc: [],
      subject: 'Hi',
      text: 'Sent with a token',
    });
    expect(smtp.received).toHaveLength(1);
  });

  it('takes a fresh token without signing in again', async () => {
    await mail.connect(login(PASSWORD, 'microsoft'));
    const logins = server.logins;
    const changes = statuses.length;
    expect(mail.unlock('a fresh token').state).toBe('ready');
    expect(statuses).toHaveLength(changes);
    await mail.sync();
    expect(server.logins).toBe(logins);
    expect(mail.status().state).toBe('ready');
  });

  it('checks again with a fresh token after one was refused', async () => {
    await mail.connect(login(PASSWORD, 'microsoft'));
    await mail.close();
    mail = makeMail();
    mail.unlock('an expired token');
    await mail.sync();
    expect(mail.status()).toMatchObject({
      state: 'error',
      error: expect.stringMatching(/Sign in with Microsoft again/) as unknown,
    });
    mail.unlock(PASSWORD);
    await mail.sync();
    expect(mail.status().state).toBe('ready');
  });
});

describe('transport', () => {
  it('sends the password only over TLS, except on this computer', () => {
    expect(transport({ host: 'imap.example.com', port: 993 })).toEqual({
      secure: true,
    });
    expect(transport({ host: 'imap.example.com', port: 143 })).toEqual({
      secure: false,
      doSTARTTLS: true,
    });
    expect(transport({ host: 'localhost', port: 1143 })).toEqual({
      secure: false,
    });
  });
});
