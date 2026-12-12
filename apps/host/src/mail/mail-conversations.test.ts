import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailMoves } from './moves.ts';

const USER = 'me@example.com';
const PASSWORD = 'app password';

/** A message; `answers` gives its In-Reply-To and References. */
function raw({
  from = 'Ann <ann@example.com>',
  to = USER,
  subject,
  id,
  day,
  answers = [],
}: {
  from?: string;
  to?: string;
  subject: string;
  id: string;
  day: number;
  answers?: string[];
}): string {
  const links = answers.length
    ? `In-Reply-To: <${answers.at(-1)}>\nReferences: ${answers.map((a) => `<${a}>`).join(' ')}\n`
    : '';
  return `From: ${from}\nTo: ${to}\nSubject: ${subject}\nMessage-ID: <${id}>\n${links}Date: ${day} Dec 2026 09:00:00 +0000\n\nText of ${id}\n`;
}

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
let moves: MailMoves;

async function connect(): Promise<void> {
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: () => undefined,
  });
  moves = new MailMoves({ db: database.db, mail });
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
}

beforeEach(async () => {
  database = openDatabase(':memory:');
  server = await startImapStandIn({ user: USER, password: PASSWORD });
  // Ann asks, I answer from another app, Ann answers back; Bob writes apart.
  server.add({
    raw: raw({ subject: 'Plan', id: 'plan@example.com', day: 1 }),
    seen: true,
  });
  server.add(
    {
      raw: raw({
        from: `Me <${USER}>`,
        to: 'Ann <ann@example.com>',
        subject: 'Re: Plan',
        id: 'mine@example.com',
        day: 2,
        answers: ['plan@example.com'],
      }),
      seen: true,
    },
    'Sent',
  );
  server.add({
    raw: raw({
      subject: 'Re: Plan',
      id: 'again@example.com',
      day: 3,
      answers: ['plan@example.com', 'mine@example.com'],
    }),
  });
  server.add({
    raw: raw({
      from: 'Bob <bob@example.com>',
      subject: 'Lunch',
      id: 'lunch@example.com',
      day: 4,
    }),
  });
  await connect();
});

afterEach(async () => {
  await mail.close();
  await server.close();
  database.close();
});

const idOf = (subject: string): number => {
  const found = mail.list().find((row) => row.subject === subject);
  if (!found) throw new Error(`no conversation ${subject}`);
  return found.id;
};

describe('conversations', () => {
  it('lists a message and its replies as one row, the user’s from Sent included', () => {
    const list = mail.list();
    expect(list.map((row) => [row.subject, row.count, row.unread])).toEqual([
      ['Lunch', 1, 1],
      ['Plan', 3, 1],
    ]);
    const plan = list[1];
    expect(plan?.people).toEqual([
      { name: 'Ann', address: 'ann@example.com' },
      { name: 'Me', address: USER },
    ]);
    expect(plan?.seen).toBe(false);
    expect(plan?.messageIds).toEqual([
      '<plan@example.com>',
      '<mine@example.com>',
      '<again@example.com>',
    ]);
    expect(mail.status().unread).toBe(2);
  });

  it('opens a conversation oldest first and marks it read', () => {
    const plan = idOf('Plan');
    const open = mail.conversation(plan);
    expect(open.id).toBe(plan);
    expect(open.messages.map((m) => [m.folder, m.messageId])).toEqual([
      ['inbox', '<plan@example.com>'],
      ['sent', '<mine@example.com>'],
      ['inbox', '<again@example.com>'],
    ]);
    expect(open.messages[1]?.recipients).toBe('Ann <ann@example.com>');
    expect(open.replyTo).toBe(open.messages[2]?.id);
    expect(mail.list().find((row) => row.id === plan)?.seen).toBe(true);
    expect(mail.status().unread).toBe(1);
  });

  it('opens a conversation by any of its messages, the sent one too', async () => {
    const plan = idOf('Plan');
    const sent = mail.conversation(plan).messages[1];
    expect(mail.conversation(sent?.id ?? 0).id).toBe(plan);
    const body = await mail.get(sent?.id ?? 0);
    expect(body.text).toContain('Text of mine@example.com');
    expect(body.folder).toBe('sent');
  });

  it('keeps the conversation’s key as a new reply comes in', async () => {
    const plan = idOf('Plan');
    server.add({
      raw: raw({
        subject: 'Re: Plan',
        id: 'third@example.com',
        day: 5,
        answers: ['plan@example.com', 'again@example.com'],
      }),
    });
    await mail.sync();
    expect(mail.list()[0]).toMatchObject({ id: plan, count: 4, unread: 2 });
  });

  it('names a conversation the same way when a reply was stored before its start', async () => {
    // The reply reaches the server first, so it gets the lower id.
    server.add({
      raw: raw({
        subject: 'Re: Trip',
        id: 'trip-reply@example.com',
        day: 9,
        answers: ['trip@example.com'],
      }),
    });
    server.add({
      raw: raw({ subject: 'Trip', id: 'trip@example.com', day: 8 }),
    });
    await mail.sync();
    const trip = idOf('Trip');
    expect(mail.conversation(trip).id).toBe(trip);
    expect(mail.list().find((row) => row.id === trip)?.seen).toBe(true);
    expect(await moves.move(trip, 'archive')).toMatchObject({ moved: 2 });
    expect(mail.list().some((row) => row.id === trip)).toBe(false);
    expect(await moves.undo(trip)).toEqual({ id: trip });
  });

  it('shows a mail sent to oneself once', async () => {
    const self = raw({
      from: `Me <${USER}>`,
      subject: 'Note to self',
      id: 'self@example.com',
      day: 6,
    });
    server.add({ raw: self, seen: true });
    server.add({ raw: self, seen: true }, 'Sent');
    await mail.sync();
    const note = idOf('Note to self');
    expect(mail.list()[0]?.count).toBe(1);
    expect(mail.conversation(note).messages).toHaveLength(1);
  });

  it('archives a whole conversation, leaves the user’s copy in Sent, and undoes it', async () => {
    const plan = idOf('Plan');
    expect(await moves.move(plan, 'archive')).toEqual({
      folder: 'Archive',
      undoable: true,
      moved: 2,
      left: 0,
    });
    expect(server.messages('Archive').map((m) => m.subject)).toEqual([
      'Plan',
      'Re: Plan',
    ]);
    expect(server.messages('Sent')).toHaveLength(1);
    expect(mail.list().map((row) => row.subject)).toEqual(['Lunch']);
    expect(await moves.undo(plan)).toEqual({ id: plan });
    expect(mail.list().map((row) => [row.subject, row.count])).toEqual([
      ['Lunch', 1],
      ['Plan', 3],
    ]);
    expect(server.messages('Archive')).toEqual([]);
  });

  it('sets and clears 50 messages in one STORE each, leaving other mail and Sent alone', async () => {
    for (let i = 0; i < 48; i++)
      server.add({
        raw: raw({
          subject: 'Re: Plan',
          id: `reply${i}@example.com`,
          day: 5,
          answers: ['plan@example.com'],
        }),
      });
    await mail.sync();
    const plan = idOf('Plan');
    mail.conversation(plan);
    await mail.sync();
    expect(server.stores).toHaveLength(1);
    expect(
      server
        .messages()
        .filter((m) => !m.seen)
        .map((m) => m.subject),
    ).toEqual(['Lunch']);
    mail.markConversation(plan, false);
    await mail.sync();
    expect(server.stores).toHaveLength(2);
    expect(server.messages().every((m) => !m.seen)).toBe(true);
    expect(server.messages('Sent')[0]?.seen).toBe(true);
  });

  it('marks a whole conversation unread', async () => {
    const plan = idOf('Plan');
    mail.conversation(plan);
    mail.markConversation(plan, false);
    await mail.sync();
    expect(mail.list().find((row) => row.id === plan)?.unread).toBe(2);
    expect(server.messages().map((m) => m.seen)).toEqual([false, false, false]);
  });
});
