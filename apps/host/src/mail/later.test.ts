import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { eq } from 'drizzle-orm';
import { mailMessages, mailScheduled } from '../db/mail-schema.ts';
import { RpcError } from '../rpc.ts';
import { TaskStore } from '../tasks/store.ts';
import { MailDrafts } from './drafts.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { MailLaterClock } from './later-clock.ts';
import { Mail } from './mail.ts';
import { MailOutbox } from './outbox.ts';
import { MailSchedule, type SentLater } from './scheduled.ts';
import { sendWithSmtp, type SendMail } from './smtp.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';
import { MailSnoozes } from './snoozes.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

const message = (n: number, subject: string, more: string[] = []) =>
  [
    `From: Ann Lee <ann@example.com>`,
    `To: ${USER}`,
    `Subject: ${subject}`,
    `Date: Thu, 10 Dec 2026 0${n}:00:00 +0000`,
    `Message-ID: <m${n}@example.com>`,
    ...more,
    '',
    `Message ${n}.`,
    '',
  ].join('\n');

let database: OpenedDatabase;
let server: ImapStandIn;
let smtp: SmtpStandIn;
let mail: Mail;
let snoozes: MailSnoozes;
let schedule: MailSchedule;
let drafts: MailDrafts;
let told: SentLater[];
/** The clock snoozes and the schedule read. */
let now: Date;
/** Makes every send fail when set. */
let refuse: string | undefined;
/** Runs once the SMTP server took a mail. */
let afterSend: (() => void) | undefined;

const send: SendMail = async (asked) => {
  if (refuse !== undefined) throw new RpcError('bad_request', refuse);
  const sent = await sendWithSmtp(asked);
  afterSend?.();
  return sent;
};

/** A schedule over the same database, as a fresh start makes one. */
function startSchedule(): MailSchedule {
  drafts = new MailDrafts({ db: database.db, changed: () => undefined });
  const outbox = new MailOutbox({
    db: database.db,
    mail,
    send,
    files: () => Promise.resolve([]),
    drafts,
  });
  return new MailSchedule({
    db: database.db,
    mail,
    outbox,
    drafts,
    sentLater: (sent) => told.push(sent),
    now: () => now,
  });
}

beforeEach(async () => {
  now = new Date('2026-12-11T10:00:00.000Z');
  refuse = undefined;
  afterSend = undefined;
  told = [];
  database = openDatabase(':memory:');
  smtp = await startSmtpStandIn({ user: USER, password: PASSWORD });
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [
      { raw: message(1, 'Lunch?') },
      { raw: message(2, 'Report') },
      { raw: message(3, 'Tickets') },
    ],
  });
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: () => undefined,
  });
  snoozes = new MailSnoozes({ db: database.db, now: () => now });
  schedule = startSchedule();
});

afterEach(async () => {
  await schedule.close();
  await mail.close();
  await server.close();
  await smtp.close();
  database.close();
});

async function connect(): Promise<void> {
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

function idOf(subject: string): number {
  const found = [...mail.list(), ...mail.snoozed()].find(
    (m) => m.subject === subject,
  );
  if (!found) throw new Error(`no ${subject}`);
  return found.id;
}

const subjects = () => mail.list().map((m) => m.subject);
const at = (iso: string) => (now = new Date(iso));

describe('snooze', () => {
  it('takes a conversation out of the inbox until its time, then brings it back on top, unread', async () => {
    await connect();
    expect(subjects()).toEqual(['Tickets', 'Report', 'Lunch?']);
    const lunch = idOf('Lunch?');
    const before = mail.status().unread ?? 0;
    expect(snoozes.snooze(lunch, '2026-12-11T12:00:00Z')).toEqual({
      until: '2026-12-11T12:00:00.000Z',
    });
    expect(subjects()).toEqual(['Tickets', 'Report']);
    expect(mail.snoozed()).toMatchObject([
      { subject: 'Lunch?', snoozedUntil: '2026-12-11T12:00:00.000Z' },
    ]);
    expect(mail.status().unread).toBe(before - 1);
    expect(mail.conversation(lunch).snoozedUntil).toBe(
      '2026-12-11T12:00:00.000Z',
    );

    at('2026-12-11T11:59:59Z');
    expect(snoozes.wake()).toBe(0);
    at('2026-12-11T12:00:00Z');
    expect(snoozes.wake()).toBe(1);
    expect(mail.snoozed()).toEqual([]);
    const [top] = mail.list();
    expect(top).toMatchObject({
      subject: 'Lunch?',
      seen: false,
      wokeAt: '2026-12-11T12:00:00.000Z',
    });
    expect(mail.conversation(lunch).snoozedUntil).toBeUndefined();
  });

  it('keeps the snooze over a restart and over the server renumbering its inbox', async () => {
    await connect();
    snoozes.snooze(idOf('Report'), '2026-12-12T08:00:00Z');
    server.renumber();
    await mail.sync();
    expect(subjects()).toEqual(['Tickets', 'Lunch?']);
    // A fresh start reads it from the workspace.
    const again = new MailSnoozes({ db: database.db, now: () => now });
    at('2026-12-12T09:00:00Z');
    expect(again.wake()).toBe(1);
    expect(subjects()[0]).toBe('Report');
  });

  it('ends when a new message comes in the conversation', async () => {
    await connect();
    const clock = new MailLaterClock({
      snoozes,
      schedule,
      syncedAt: () => mail.syncedAt(),
      changed: () => undefined,
    });
    snoozes.snooze(idOf('Lunch?'), '2026-12-15T08:00:00Z');
    await clock.check();
    server.add({
      raw: message(4, 'Re: Lunch?', [
        'In-Reply-To: <m1@example.com>',
        'References: <m1@example.com>',
      ]),
    });
    await mail.sync();
    expect(subjects()).toContain('Lunch?');
    await clock.check();
    // Its time passes without bringing it back a second time.
    at('2026-12-15T09:00:00Z');
    expect(snoozes.wake()).toBe(0);
    expect(mail.snoozed()).toEqual([]);
  });

  it('puts a conversation back as it was on Unsnooze', async () => {
    await connect();
    const report = idOf('Report');
    mail.conversation(report);
    snoozes.snooze(report, '2026-12-12T08:00:00Z');
    snoozes.unsnooze(report);
    expect(subjects()).toEqual(['Tickets', 'Report', 'Lunch?']);
    expect(mail.list()[1]).toMatchObject({ seen: true });
    expect(mail.list()[1]?.wokeAt).toBeUndefined();
  });

  it('refuses a time gone by or a year away', async () => {
    await connect();
    const id = idOf('Lunch?');
    expect(() => snoozes.snooze(id, '2026-12-11T09:00:00Z')).toThrow(
      /from now on/,
    );
    expect(() => snoozes.snooze(id, '2028-01-01T09:00:00Z')).toThrow(
      /within a year/,
    );
    expect(subjects()).toContain('Lunch?');
  });
});

describe('send later', () => {
  const later = '2026-12-11T12:00:00Z';
  const reply = (id: number, text = 'Friday works.') => ({
    id,
    kind: 'reply' as const,
    to: ['ann@example.com'],
    cc: [],
    bcc: [],
    text,
  });

  it('keeps a reply until its time, then sends it and marks the message replied', async () => {
    await connect();
    const id = idOf('Lunch?');
    mail.conversation(id);
    new MailOutbox({
      db: database.db,
      mail,
      send,
      files: () => Promise.resolve([]),
    }).saveDraft(id, 'Friday works.', {
      kind: 'reply',
      to: 'ann@example.com',
      cc: '',
      bcc: '',
    });
    const scheduled = schedule.scheduleReply({
      mail: reply(id),
      sendAt: later,
    });
    expect(scheduled).toMatchObject({
      kind: 'reply',
      answers: id,
      subject: 'Re: Lunch?',
      sendAt: '2026-12-11T12:00:00.000Z',
      state: 'waiting',
    });
    // The reply box's draft moved into the schedule.
    expect(mail.conversation(id).messages[0]?.drafted).toBe(false);

    await schedule.sendDue();
    expect(smtp.received).toHaveLength(0);
    at('2026-12-11T12:00:30Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0]?.raw).toContain('In-Reply-To: <m1@example.com>');
    expect(smtp.received[0]?.raw).toContain('Friday works.');
    expect(schedule.list()).toEqual([]);
    expect(mail.list().find((m) => m.id === id)?.replied).toBe(true);
    expect(told).toEqual([
      {
        subject: 'Re: Lunch?',
        to: 'ann@example.com',
        sendAt: '2026-12-11T12:00:00.000Z',
        late: false,
      },
    ]);
  });

  it('sends mail due while Ariadne was closed at the next start, once the account unlocks, and says it went late', async () => {
    await connect();
    schedule.scheduleNew({
      mail: {
        to: ['"Park, Bo" <bo@example.com>'],
        cc: [],
        bcc: ['Secret <private@example.com>'],
        subject: 'Plans',
        text: 'See you there.',
      },
      sendAt: later,
    });
    await mail.close();
    // Next start: the app hasn't handed over the password yet.
    mail = new Mail({
      db: database.db,
      tasks: new TaskStore(database.db),
      open: openImapSession,
      changed: () => undefined,
    });
    schedule = startSchedule();
    at('2026-12-11T15:00:00Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(0);
    expect(schedule.list()[0]?.bcc).toEqual(['Secret <private@example.com>']);
    mail.unlock(PASSWORD);
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(1);
    expect(smtp.received[0]?.raw).toContain('To: "Park, Bo" <bo@example.com>');
    expect(smtp.received[0]?.to).toEqual([
      'bo@example.com',
      'private@example.com',
    ]);
    expect(smtp.received[0]?.raw).not.toContain('private@example.com');
    expect(told).toEqual([
      expect.objectContaining({ subject: 'Plans', late: true }),
    ]);
  });

  it('turns a new mail’s draft into a scheduled mail and back into a draft', async () => {
    await connect();
    const draft = drafts.save({
      to: 'bo@example.com',
      cc: '',
      bcc: '',
      subject: 'Plans',
      text: 'See you there.',
    });
    const scheduled = schedule.scheduleNew({
      mail: {
        to: ['bo@example.com'],
        cc: [],
        bcc: [],
        subject: 'Plans',
        text: 'See you there.',
        draftId: draft.id,
      },
      sendAt: later,
    });
    expect(drafts.list()).toEqual([]);
    const back = schedule.unschedule(scheduled.id);
    expect(back.kind).toBe('new');
    expect(drafts.list()).toMatchObject([
      { id: back.id, to: 'bo@example.com', subject: 'Plans' },
    ]);
    expect(schedule.list()).toEqual([]);
    at('2026-12-11T13:00:00Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(0);
  });

  it('puts a reply back in its message’s reply box when taken off the schedule', async () => {
    await connect();
    const id = idOf('Report');
    const scheduled = schedule.scheduleReply({
      mail: {
        ...reply(id, 'Thanks!'),
        kind: 'replyAll',
        cc: ['cy@example.com'],
      },
      sendAt: later,
    });
    expect(schedule.unschedule(scheduled.id)).toEqual({ kind: 'reply', id });
    const outbox = new MailOutbox({
      db: database.db,
      mail,
      send,
      files: () => Promise.resolve([]),
    });
    expect(await outbox.current(id)).toMatchObject({
      kind: 'replyAll',
      to: 'ann@example.com',
      cc: 'cy@example.com',
      draft: 'Thanks!',
    });
  });

  it('never writes over a reply written since, on Cancel or when it goes out', async () => {
    await connect();
    const id = idOf('Report');
    const scheduled = schedule.scheduleReply({
      mail: reply(id, 'Thanks!'),
      sendAt: later,
    });
    const outbox = new MailOutbox({
      db: database.db,
      mail,
      send,
      files: () => Promise.resolve([]),
    });
    outbox.saveDraft(id, 'One more thing.', {
      kind: 'reply',
      to: 'ann@example.com',
      cc: '',
      bcc: '',
    });
    expect(() => schedule.unschedule(scheduled.id)).toThrow(/another reply/);
    at('2026-12-11T12:00:30Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(1);
    expect((await outbox.current(id)).draft).toBe('One more thing.');
  });

  it('never sends again what the SMTP server took, whatever fails after', async () => {
    await connect();
    const id = idOf('Tickets');
    schedule.scheduleReply({ mail: reply(id), sendAt: later });
    // The message goes from Ariadne right as the reply leaves.
    afterSend = () => {
      database.db.delete(mailMessages).where(eq(mailMessages.id, id)).run();
    };
    at('2026-12-11T12:00:30Z');
    await schedule.sendDue();
    at('2026-12-11T12:30:00Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(1);
    expect(schedule.list()).toEqual([]);
    expect(told).toMatchObject([{ subject: 'Re: Tickets' }]);
    expect(told[0]?.error).toBeUndefined();
  });

  it('sends at once on Send now', async () => {
    await connect();
    const scheduled = schedule.scheduleReply({
      mail: reply(idOf('Tickets')),
      sendAt: later,
    });
    expect(await schedule.sendNow(scheduled.id)).toEqual({
      sentAt: '2026-12-11T10:00:00.000Z',
    });
    expect(smtp.received).toHaveLength(1);
    expect(schedule.list()).toEqual([]);
    await expect(schedule.sendNow(scheduled.id)).rejects.toThrow(/was sent/);
  });

  it('tries a failed send again a few times, then waits for the user', async () => {
    await connect();
    schedule.scheduleReply({ mail: reply(idOf('Tickets')), sendAt: later });
    refuse = 'The mail server is down.';
    for (const time of [
      '2026-12-11T12:00:00Z',
      '2026-12-11T12:05:00Z',
      '2026-12-11T12:10:00Z',
      '2026-12-11T12:15:00Z',
    ]) {
      at(time);
      await schedule.sendDue();
    }
    expect(told.map((each) => each.retrying)).toEqual([true, true, false]);
    expect(schedule.list()).toMatchObject([
      {
        state: 'failed',
        error: 'The mail server is down.',
        retrying: false,
      },
    ]);
    refuse = undefined;
    at('2026-12-11T14:00:00Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(0);
  });

  it('never sends twice what was going out when Ariadne stopped', async () => {
    await connect();
    const scheduled = schedule.scheduleReply({
      mail: reply(idOf('Tickets')),
      sendAt: later,
    });
    database.db.update(mailScheduled).set({ state: 'sending' }).run();
    schedule = startSchedule();
    at('2026-12-11T13:00:00Z');
    await schedule.sendDue();
    expect(smtp.received).toHaveLength(0);
    expect(schedule.list()).toMatchObject([
      { id: scheduled.id, state: 'failed', retrying: false },
    ]);
    expect(schedule.list()[0]?.error).toMatch(/Look in Sent/);
  });

  it('keeps a reply whose message went, and makes it a new mail on Edit', async () => {
    await connect();
    const id = idOf('Lunch?');
    const scheduled = schedule.scheduleReply({
      mail: reply(id),
      sendAt: later,
    });
    server.remove(1);
    await mail.sync();
    expect(schedule.list()).toMatchObject([{ answers: null }]);
    at('2026-12-11T12:01:00Z');
    await schedule.sendDue();
    expect(told[0]?.error).toMatch(/no longer in Ariadne/);
    const back = schedule.unschedule(scheduled.id);
    expect(back.kind).toBe('new');
    expect(drafts.list()).toMatchObject([
      { subject: 'Re: Lunch?', to: 'ann@example.com', text: 'Friday works.' },
    ]);
  });

  it('holds what has not gone out when the account is disconnected', async () => {
    await connect();
    schedule.scheduleReply({ mail: reply(idOf('Tickets')), sendAt: later });
    mail.disconnect();
    await connect();
    now = new Date('2026-12-12T10:00:00.000Z');
    await schedule.sendDue();
    expect(smtp.received).toEqual([]);
    expect(schedule.list()).toMatchObject([
      { state: 'failed', error: expect.stringMatching(/disconnected/) },
    ]);
  });

  it('refuses a time gone by', async () => {
    await connect();
    expect(() =>
      schedule.scheduleReply({
        mail: reply(idOf('Tickets')),
        sendAt: '2026-12-11T09:00:00Z',
      }),
    ).toThrow(/from now on/);
    expect(schedule.list()).toEqual([]);
  });
});
