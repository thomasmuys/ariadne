import { PAGE_CONTENT_FIELD, type MailStatus } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass "word" 1';

function raw({
  from = 'Ann Lee <ann@example.com>',
  subject,
  date,
  body = 'Hello there',
  type = 'text/plain',
}: {
  from?: string;
  subject: string;
  date: string;
  body?: string;
  type?: string;
}): string {
  return `From: ${from}\nTo: ${USER}\nSubject: ${subject}\nDate: ${date}\nContent-Type: ${type}; charset=utf-8\n\n${body}\n`;
}

let database: OpenedDatabase;
let server: ImapStandIn;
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

const login = (password = PASSWORD) => ({
  account: { host: '127.0.0.1', port: server.port, user: USER },
  password,
});

beforeEach(async () => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  statuses = [];
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [
      {
        raw: raw({ subject: 'Older', date: 'Mon, 07 Dec 2026 09:00:00 +0000' }),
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
  database.close();
});

describe('Mail', () => {
  it('starts with no account', () => {
    expect(mail.status()).toEqual({
      account: null,
      state: 'none',
      syncedAt: null,
    });
    expect(mail.list()).toEqual([]);
  });

  it('connects, then lists the inbox newest first with decoded headers', async () => {
    const status = await mail.connect(login());
    expect(status).toMatchObject({
      account: { host: '127.0.0.1', port: server.port, user: USER },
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
    });
    expect(mail.list()).toEqual([]);
    expect(() => mail.unlock(PASSWORD)).toThrow(/No mail account/);
  });
});
