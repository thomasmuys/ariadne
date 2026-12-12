import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offered } from '../conversations/tools.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceServer } from '../mcp.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { MailAgent } from './agent.ts';
import { MailDrafts } from './drafts.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailMoves } from './moves.ts';
import { MailOutbox } from './outbox.ts';
import { MailUnsubscriber } from './unsubscribe.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

const message = (subject: string, header: string | undefined) =>
  [
    'From: Weekly News <news@news.example>',
    `To: ${USER}`,
    `Subject: ${subject}`,
    'Date: Thu, 10 Dec 2026 09:30:00 +0000',
    `Message-ID: <${subject.replace(/\W/g, '')}@news.example>`,
    ...(header ? [`List-Unsubscribe: ${header}`] : []),
    '',
    'News.',
    '',
  ].join('\r\n');

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
let client: Client;
let sent: unknown[];
let posts: string[];

beforeEach(async () => {
  database = openDatabase(':memory:');
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [
      { raw: message('By mail', '<mailto:off@news.example>') },
      { raw: message('Web only', '<https://news.example/page>') },
      { raw: message('No header', undefined) },
    ],
  });
  const tasks = new TaskStore(database.db);
  mail = new Mail({
    db: database.db,
    tasks,
    open: openImapSession,
    changed: () => undefined,
  });
  sent = [];
  posts = [];
  const send = (asked: unknown) => {
    sent.push(asked);
    return Promise.resolve();
  };
  const drafts = new MailDrafts({ db: database.db, changed: () => undefined });
  const agent = new MailAgent({
    db: database.db,
    mail,
    moves: new MailMoves({ db: database.db, mail }),
    outbox: new MailOutbox({
      db: database.db,
      mail,
      send,
      files: () => Promise.resolve([]),
      drafts,
    }),
    drafts,
    unsubscriber: new MailUnsubscriber({
      db: database.db,
      mail,
      send,
      web: {
        post: (url) => {
          posts.push(url);
          return Promise.resolve({ ok: true });
        },
      },
    }),
  });
  await mail.connect({
    account: {
      host: '127.0.0.1',
      port: server.port,
      user: USER,
      smtp: { host: '127.0.0.1', port: 1 },
      signIn: 'password',
    },
    secret: PASSWORD,
  });
  const mcp = workspaceServer({
    pages: new PageStore(database.db),
    tasks,
    mail: agent,
  });
  client = new Client({ name: 'test', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverSide);
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await mail.close();
  await server.close();
  database.close();
});

async function call(name: string, id: number) {
  const result = (await client.callTool({
    name,
    arguments: { id },
  })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? '', isError: !!result.isError };
}

const idOf = (subject: string) => {
  const found = mail.list().find((c) => c.subject === subject);
  if (!found) throw new Error(`${subject} is not listed`);
  return found.id;
};

describe('unsubscribe tools', () => {
  it('lists how each conversation offers to unsubscribe', async () => {
    expect((await call('list_mail_unsubscribe', idOf('By mail'))).text).toBe(
      'Mail from Weekly News <news@news.example> can be unsubscribed by a mail to off@news.example, which unsubscribe_mail sends from the user’s account.',
    );
    expect(
      (await call('list_mail_unsubscribe', idOf('Web only'))).text,
    ).toContain('only on its web page (https://news.example/page)');
    expect(
      (await call('list_mail_unsubscribe', idOf('No header'))).text,
    ).toContain('names no way to unsubscribe');
  });

  it('unsubscribes only once by sender address', async () => {
    const done = await call('unsubscribe_mail', idOf('By mail'));
    expect(done.isError).toBe(false);
    expect(done.text).toContain('Sent the unsubscribe mail');
    expect(sent).toHaveLength(1);

    const again = await call('unsubscribe_mail', idOf('By mail'));
    expect(again.isError).toBe(false);
    expect(again.text).toContain('already unsubscribed');
    expect(
      (await call('list_mail_unsubscribe', idOf('Web only'))).text,
    ).toContain('already unsubscribed');
    expect(sent).toHaveLength(1);
  });

  it('leaves a web page and no header to the user', async () => {
    const web = await call('unsubscribe_mail', idOf('Web only'));
    expect(web).toMatchObject({ isError: true });
    expect(web.text).toContain('Press Unsubscribe in the Mail view');
    const none = await call('unsubscribe_mail', idOf('No header'));
    expect(none).toEqual({
      isError: true,
      text: 'This mail has no unsubscribe link.',
    });
    expect(sent).toHaveLength(0);
    expect(posts).toHaveLength(0);
  });

  it('lets the assistant read the options but leaves unsubscribing to the user', () => {
    expect(offered('list_mail_unsubscribe')).toBe(true);
    expect(offered('unsubscribe_mail')).toBe(false);
  });
});
