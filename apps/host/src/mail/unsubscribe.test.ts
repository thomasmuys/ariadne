import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import type { PostAnswer } from '../web-fetch.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { sendWithSmtp } from './smtp.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';
import { MailStore } from './store.ts';
import { MailUnsubscriber } from './unsubscribe.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

/** A newsletter whose header offers `unsubscribe`, and the one-click POST if `post`. */
function newsletter(
  subject: string,
  {
    unsubscribe,
    post = false,
    id,
  }: { unsubscribe?: string; post?: boolean; id: string },
): string {
  return [
    'From: Weekly News <news@news.example>',
    `To: ${USER}`,
    `Subject: ${subject}`,
    'Date: Thu, 10 Dec 2026 09:30:00 +0000',
    `Message-ID: <${id}@news.example>`,
    ...(unsubscribe ? [`List-Unsubscribe: ${unsubscribe}`] : []),
    ...(post ? ['List-Unsubscribe-Post: List-Unsubscribe=One-Click'] : []),
    '',
    'This week in news.',
    '',
  ].join('\r\n');
}

let database: OpenedDatabase;
let server: ImapStandIn;
let smtp: SmtpStandIn;
let mail: Mail;
let posts: { url: string; form: string }[];
let answer: () => Promise<PostAnswer>;
let unsubscriber: MailUnsubscriber;

async function start(messages: string[]): Promise<void> {
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: messages.map((raw) => ({ raw })),
  });
  await mail.connect({
    account: {
      host: '127.0.0.1',
      port: server.port,
      user: USER,
      smtp: { host: '127.0.0.1', port: smtp.port },
      signIn: 'password',
    },
    secret: PASSWORD,
  });
}

const idOf = (subject: string): number => {
  const found = mail.list().find((m) => m.subject === subject);
  if (!found) throw new Error(`no ${subject}`);
  return found.id;
};

beforeEach(async () => {
  database = openDatabase(':memory:');
  smtp = await startSmtpStandIn({ user: USER, password: PASSWORD });
  startHost();
});

function startHost() {
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: () => undefined,
  });
  posts = [];
  answer = () => Promise.resolve({ ok: true });
  unsubscriber = new MailUnsubscriber({
    db: database.db,
    mail,
    send: sendWithSmtp,
    web: {
      post: (url, { form }) => {
        posts.push({ url, form });
        return answer();
      },
    },
  });
}

afterEach(async () => {
  await mail.close();
  await server.close();
  await smtp.close();
  database.close();
});

describe('MailUnsubscriber', () => {
  it('remembers a list across cached reads and a relaunch, independently of other lists', async ({
    onTestFinished,
  }) => {
    const dir = mkdtempSync(join(tmpdir(), 'mail-unsubscribe-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'workspace.db');
    await mail.close();
    database.close();
    database = openDatabase(path);
    startHost();
    const issue = (id: string, list: string) =>
      newsletter(id, {
        id,
        unsubscribe: '<https://news.example/u>',
        post: true,
      }).replace('Subject:', 'List-Id: News <' + list + '>\r\nSubject:');
    await start([
      issue('First', 'weekly.example'),
      issue('Second', 'WEEKLY.example'),
      issue('Daily', 'daily.example'),
    ]);
    const first = idOf('First');
    const second = idOf('Second');
    await mail.get(second);
    await unsubscriber.unsubscribe(first);
    const date = (await mail.get(second)).unsubscribe?.unsubscribedAt;
    expect(date).toMatch(/^\d{4}-/);
    expect(
      (await mail.get(idOf('Daily'))).unsubscribe?.unsubscribedAt,
    ).toBeUndefined();
    await mail.close();
    database.close();
    database = openDatabase(path);
    startHost();
    mail.unlock(PASSWORD);
    await mail.sync();
    expect((await mail.get(first)).unsubscribe?.unsubscribedAt).toBe(date);
    expect((await unsubscriber.unsubscribe(second)).via).toBe('already');
    expect(posts).toHaveLength(0);
    mail.disconnect();
    expect(
      new MailStore(database.db).unsubscribedAt('list:weekly.example'),
    ).toBeUndefined();
  });

  it('sends the one-click request when the header offers it, and no mail', async () => {
    await start([
      newsletter('Issue 12', {
        id: 'n12',
        unsubscribe: '<mailto:off@news.example>, <https://news.example/u?id=7>',
        post: true,
      }),
    ]);
    const id = idOf('Issue 12');
    expect(await unsubscriber.options(id)).toEqual({
      via: 'one-click',
      target: 'https://news.example/u?id=7',
      key: 'from:news@news.example',
      messageId: id,
      from: { name: 'Weekly News', address: 'news@news.example' },
    });
    expect(await unsubscriber.unsubscribe(id)).toMatchObject({
      via: 'one-click',
      from: { name: 'Weekly News', address: 'news@news.example' },
    });
    expect(posts).toEqual([
      {
        url: 'https://news.example/u?id=7',
        form: 'List-Unsubscribe=One-Click',
      },
    ]);
    expect(smtp.received).toHaveLength(0);
  });

  it('sends the unsubscribe mail from the account to the list only', async () => {
    await start([
      newsletter('Issue 13', {
        id: 'n13',
        unsubscribe:
          '<mailto:off@news.example?subject=remove%20me&body=please>',
      }),
    ]);
    const id = idOf('Issue 13');
    expect((await unsubscriber.unsubscribe(id)).via).toBe('mail');
    expect(posts).toHaveLength(0);
    expect(smtp.received).toHaveLength(1);
    const raw = smtp.received[0]?.raw ?? '';
    expect(raw).toMatch(/^From: me@example\.com/m);
    expect(raw).toMatch(/^To: off@news\.example/m);
    expect(raw).toMatch(/^Subject: remove me/m);
    expect(raw).toContain('please');
  });

  it('falls back to the mail when the one-click request is refused', async () => {
    answer = () => Promise.resolve({ ok: false, status: 500 });
    await start([
      newsletter('Issue 14', {
        id: 'n14',
        unsubscribe: '<https://news.example/u>, <mailto:off@news.example>',
        post: true,
      }),
    ]);
    expect((await unsubscriber.unsubscribe(idOf('Issue 14'))).via).toBe('mail');
    expect(posts).toHaveLength(1);
    expect(smtp.received).toHaveLength(1);
  });

  it('says what happened when the one-click request fails and there is no mail', async () => {
    answer = () => Promise.reject(new Error('ECONNREFUSED'));
    await start([
      newsletter('Issue 15', {
        id: 'n15',
        unsubscribe: '<https://news.example/u>',
        post: true,
      }),
    ]);
    await expect(unsubscriber.unsubscribe(idOf('Issue 15'))).rejects.toThrow(
      'Ariadne could not reach news.example to unsubscribe.',
    );
    answer = () => Promise.resolve({ ok: false, status: 404 });
    await expect(unsubscriber.unsubscribe(idOf('Issue 15'))).rejects.toThrow(
      'news.example refused the unsubscribe (it answered 404).',
    );
    answer = () => Promise.resolve({ ok: false, status: 302 });
    await expect(unsubscriber.unsubscribe(idOf('Issue 15'))).rejects.toThrow(
      'news.example sent Ariadne to another page instead of unsubscribing.',
    );
  });

  it('leaves a web page to the app, and refuses mail without the header', async () => {
    await start([
      newsletter('Issue 16', {
        id: 'n16',
        unsubscribe: '<https://news.example/page>',
      }),
      newsletter('Plain', { id: 'p1' }),
    ]);
    const web = idOf('Issue 16');
    expect((await unsubscriber.options(web))?.via).toBe('web');
    await expect(unsubscriber.unsubscribe(web)).rejects.toThrow(
      'only takes unsubscribes on its web page',
    );
    expect(posts).toHaveLength(0);
    const plain = idOf('Plain');
    expect(await unsubscriber.options(plain)).toBeNull();
    await expect(unsubscriber.unsubscribe(plain)).rejects.toThrow(
      'This mail has no unsubscribe link.',
    );
    expect(smtp.received).toHaveLength(0);
  });

  it('sends once when pressed twice while the first is on its way', async () => {
    let release = () => undefined as void;
    answer = () =>
      new Promise((resolve) => {
        release = () => resolve({ ok: true });
      });
    await start([
      newsletter('Issue 17', {
        id: 'n17',
        unsubscribe: '<https://news.example/u>',
        post: true,
      }),
    ]);
    const id = idOf('Issue 17');
    const first = unsubscriber.unsubscribe(id);
    const second = unsubscriber.unsubscribe(id);
    await expect.poll(() => posts.length).toBe(1);
    release();
    await Promise.all([first, second]);
    expect(posts).toHaveLength(1);
  });

  it('takes a header from the conversation only from the same sender', async () => {
    const reply = (from: string, id: string) =>
      [
        `From: ${from}`,
        `To: ${USER}`,
        'Subject: Re: Issue 18',
        'Date: Fri, 11 Dec 2026 09:30:00 +0000',
        `Message-ID: <${id}@example.com>`,
        'In-Reply-To: <n18@news.example>',
        'References: <n18@news.example>',
        '',
        'Thanks!',
        '',
      ].join('\r\n');
    await start([
      newsletter('Issue 18', {
        id: 'n18',
        unsubscribe: '<mailto:off@news.example>',
      }),
      reply('Ann <ann@example.com>', 'ann1'),
    ]);
    const conversation = mail.list().find((m) => m.subject === 'Issue 18');
    const rows = conversation
      ? mail.conversation(conversation.id).messages
      : [];
    const ann = rows.find((m) => m.from.address === 'ann@example.com');
    const news = rows.find((m) => m.from.address === 'news@news.example');
    expect(ann && news).toBeTruthy();
    expect(await unsubscriber.options(ann?.id ?? 0)).toBeNull();
    expect((await unsubscriber.options(news?.id ?? 0))?.via).toBe('mail');
  });
});
