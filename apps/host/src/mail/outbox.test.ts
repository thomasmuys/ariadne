import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { MailAttachments } from './attachments.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailDrafts } from './drafts.ts';
import { MailOutbox } from './outbox.ts';
import { sendWithSmtp } from './smtp.ts';
import { startSmtpStandIn, type SmtpStandIn } from './smtp-stand-in.ts';
import { FileStore } from '../files/store.ts';
import { PageStore } from '../pages.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

const lunch = [
  'From: Ann Lee <ann@example.com>',
  'Reply-To: Ann at work <ann@work.example>',
  `To: ${USER}, "Bo, the planner" <bo@example.com>`,
  `Cc: Cy <cy@example.com>, ME@example.com, not an address`,
  'Subject: Lunch?',
  'Date: Thu, 10 Dec 2026 09:30:00 +0000',
  'Message-ID: <q1@example.com>',
  'References: <q0@example.com>',
  '',
  'Shall we meet on Friday?',
  '',
].join('\n');

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

/** A message with some text and a PDF attached. */
const withFile = [
  `From: Dee <dee@example.com>\r\nTo: ${USER}\r\nSubject: Report\r\n`,
  'Date: Wed, 09 Dec 2026 09:00:00 +0000\r\nMessage-ID: <r1@example.com>\r\n',
  'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n',
  '--b\r\nContent-Type: text/plain\r\n\r\nThe report is attached.\r\n',
  '--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename="report.pdf"\r\n',
  `Content-Transfer-Encoding: base64\r\n\r\n${PDF.toString('base64')}\r\n`,
  '--b--\r\n',
].join('');

let database: OpenedDatabase;
let server: ImapStandIn;
let smtp: SmtpStandIn;
let mail: Mail;
let outbox: MailOutbox;

const login = (smtpServer: boolean = true) => ({
  account: {
    host: '127.0.0.1',
    port: server.port,
    user: USER,
    smtp: smtpServer ? { host: '127.0.0.1', port: smtp.port } : null,
    signIn: 'password' as const,
  },
  secret: PASSWORD,
});

beforeEach(async () => {
  database = openDatabase(':memory:');
  smtp = await startSmtpStandIn({ user: USER, password: PASSWORD });
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw: withFile }, { raw: lunch }],
  });
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: () => undefined,
  });
  const files = new FileStore(database.db);
  const attachments = new MailAttachments({
    db: database.db,
    mail,
    files,
    pages: new PageStore(database.db),
  });
  outbox = new MailOutbox({
    db: database.db,
    mail,
    send: sendWithSmtp,
    files: (id) => attachments.all(id),
  });
});

afterEach(async () => {
  await mail.close();
  await server.close();
  await smtp.close();
  database.close();
});

async function idOf(subject: string, smtpServer = true): Promise<number> {
  await mail.connect(login(smtpServer));
  const found = mail.list().find((m) => m.subject === subject);
  if (!found) throw new Error(`no ${subject}`);
  return found.id;
}

/** The headers of the one mail the SMTP stand-in took. */
function sentHeaders(): string {
  expect(smtp.received).toHaveLength(1);
  return (smtp.received[0]?.raw ?? '').split('\r\n\r\n')[0] ?? '';
}

const nobody = { cc: [], bcc: [] };

describe('replies', () => {
  it('keeps the original sender name in the delivered reply', async () => {
    const id = await idOf('Report');
    const { to } = await outbox.reply(id, 'reply');
    await outbox.send({
      id,
      kind: 'reply',
      to: [to],
      ...nobody,
      text: 'Thanks',
    });
    expect(sentHeaders()).toContain('To: Dee <dee@example.com>');
  });

  it('answers the Reply-To address and keeps the thread', async () => {
    const id = await idOf('Lunch?');
    expect(await outbox.reply(id, 'reply')).toMatchObject({
      kind: 'reply',
      to: 'Ann at work <ann@work.example>',
      cc: '',
      bcc: '',
      subject: 'Re: Lunch?',
      replyTo: { address: 'ann@work.example' },
    });
    const reply = await outbox.send({
      id,
      kind: 'reply',
      to: ['ann@work.example'],
      ...nobody,
      text: 'Friday works.\nAnn? See you.',
    });
    expect(reply).toMatchObject({ draft: null, kind: 'reply' });
    expect(reply.repliedAt).not.toBeNull();
    const [sent] = smtp.received;
    expect(sent?.from).toBe(USER);
    expect(sent?.to).toEqual(['ann@work.example']);
    const headers = sentHeaders();
    expect(headers).toContain('Subject: Re: Lunch?');
    expect(headers).toContain('In-Reply-To: <q1@example.com>');
    expect(headers).toContain('References: <q0@example.com> <q1@example.com>');
    expect(sent?.raw).toContain('> Shall we meet on Friday?');
    expect(mail.list().find((m) => m.id === id)?.replied).toBe(true);
  });

  it('replies to all but the user, quoting names with commas', async () => {
    const id = await idOf('Lunch?');
    expect(await outbox.reply(id, 'replyAll')).toMatchObject({
      kind: 'replyAll',
      to: 'Ann at work <ann@work.example>, "Bo, the planner" <bo@example.com>',
      cc: 'Cy <cy@example.com>',
      bcc: '',
    });
  });

  it('sends Cc in the headers and Bcc only in the envelope', async () => {
    const id = await idOf('Lunch?');
    await outbox.send({
      id,
      kind: 'replyAll',
      to: ['ann@work.example', 'bo@example.com'],
      cc: ['cy@example.com', 'BO@example.com'],
      bcc: ['secret@example.com'],
      text: 'Friday it is.',
    });
    expect(smtp.received[0]?.to).toEqual([
      'ann@work.example',
      'bo@example.com',
      'cy@example.com',
      'secret@example.com',
    ]);
    const headers = sentHeaders();
    expect(headers).toMatch(/^Cc: cy@example.com$/m);
    expect(headers).not.toMatch(/^Bcc:/im);
    expect(headers).not.toContain('secret@example.com');
  });

  it('keeps a draft with its kind and fields, also when sending fails', async () => {
    const id = await idOf('Lunch?');
    const head = {
      kind: 'replyAll' as const,
      to: 'ann@work.example, bo@exa',
      cc: '',
      bcc: 'me2@example.com',
    };
    outbox.saveDraft(id, 'Thanks!', head);
    expect(await outbox.current(id)).toMatchObject({
      ...head,
      draft: 'Thanks!',
    });
    expect(mail.conversation(id).messages.at(-1)?.drafted).toBe(true);
    outbox.saveDraft(id, null, head);
    expect(await outbox.current(id)).toMatchObject({
      kind: 'reply',
      to: 'Ann at work <ann@work.example>',
      draft: null,
    });
    await smtp.close();
    await expect(
      outbox.send({
        id,
        kind: 'forward',
        to: ['zed@example.com'],
        ...nobody,
        text: 'Second try',
      }),
    ).rejects.toThrow(/could not send/);
    expect(await outbox.current(id)).toMatchObject({
      kind: 'forward',
      to: 'zed@example.com',
      draft: 'Second try',
      forwardedAt: null,
    });
  });

  it('sends one reply for two presses at once', async () => {
    const id = await idOf('Lunch?');
    const send = (text: string) =>
      outbox.send({
        id,
        kind: 'reply',
        to: ['ann@example.com'],
        ...nobody,
        text,
      });
    const first = send('Once');
    await expect(send('Twice')).rejects.toThrow(/already being sent/);
    await first;
    expect(smtp.received).toHaveLength(1);
  });

  it('asks for the SMTP server when the account has none', async () => {
    const id = await idOf('Lunch?', false);
    await expect(
      outbox.send({
        id,
        kind: 'reply',
        to: ['ann@example.com'],
        ...nobody,
        text: 'Hi',
      }),
    ).rejects.toThrow(/SMTP server/);
    expect(smtp.received).toEqual([]);
  });
});

describe('forwards', () => {
  it('starts with nobody and carries the message and its files', async () => {
    const id = await idOf('Report');
    expect(await outbox.reply(id, 'forward')).toMatchObject({
      kind: 'forward',
      to: '',
      cc: '',
      subject: 'Fwd: Report',
    });
    const forwarded = await outbox.send({
      id,
      kind: 'forward',
      to: ['zed@example.com'],
      ...nobody,
      text: '',
    });
    expect(forwarded).toMatchObject({ draft: null, repliedAt: null });
    expect(forwarded.forwardedAt).not.toBeNull();
    const headers = sentHeaders();
    expect(headers).toContain('Subject: Fwd: Report');
    expect(headers).not.toMatch(/^In-Reply-To:/m);
    const raw = smtp.received[0]?.raw ?? '';
    expect(raw).toContain('---------- Forwarded message ---------');
    expect(raw).toContain('From: Dee <dee@example.com>');
    expect(raw).toContain('The report is attached.');
    expect(raw).toContain('filename=report.pdf');
    expect(raw).toContain(PDF.toString('base64'));
    // A forward is not an answer.
    expect(mail.list().find((m) => m.id === id)?.replied).toBe(false);
  });
});

describe('new mail', () => {
  it('encodes names, quotes commas and keeps blind copies private', async () => {
    await mail.connect(login());
    await outbox.sendNew({
      to: ['"Ruiz, Ana" <ana@example.com>'],
      cc: ['Léa <lea@example.com>'],
      bcc: ['Private Person <secret@example.com>'],
      subject: 'Plans',
      text: 'Hello',
    });
    expect(smtp.received[0]?.to).toEqual([
      'ana@example.com',
      'lea@example.com',
      'secret@example.com',
    ]);
    const headers = sentHeaders();
    expect(headers).toContain('To: "Ruiz, Ana" <ana@example.com>');
    expect(headers).toContain('Cc: =?UTF-8?Q?L=C3=A9a?= <lea@example.com>');
    expect(headers).not.toMatch(/Private Person|secret@example.com|^Bcc:/im);
  });

  it('goes to the given addresses only, each once', async () => {
    await mail.connect(login());
    const { sentAt } = await outbox.sendNew({
      to: ['ann@example.com', 'Bo@Example.com', 'bo@example.com'],
      cc: ['ann@example.com', 'cy@example.com'],
      bcc: ['dee@example.com'],
      subject: 'Plans\r\nBcc: evil@example.com',
      text: 'Shall we meet?\nBcc: evil@example.com',
    });
    expect(Date.parse(sentAt)).not.toBeNaN();
    // The local part keeps its case; nodemailer lowercases the domain.
    expect(smtp.received[0]?.to).toEqual([
      'ann@example.com',
      'Bo@example.com',
      'cy@example.com',
      'dee@example.com',
    ]);
    const headers = sentHeaders();
    expect(headers).toMatch(/^Subject: Plans Bcc: evil@example.com$/m);
    expect(headers).toMatch(/^Cc: cy@example.com$/m);
    expect(headers).not.toMatch(/^Bcc:/m);
    expect(headers).not.toMatch(/^In-Reply-To:/m);
  });

  it('sends one new mail for two presses at once', async () => {
    await mail.connect(login());
    const draft = {
      to: ['ann@example.com'],
      ...nobody,
      subject: 'Hi',
      text: 'Once',
    };
    const first = outbox.sendNew(draft);
    await expect(outbox.sendNew(draft)).rejects.toThrow(/already being sent/);
    await first;
    expect(smtp.received).toHaveLength(1);
    await outbox.sendNew(draft);
    expect(smtp.received).toHaveLength(2);
  });

  it('drops the draft it was written in once sent, and keeps it when sending fails', async () => {
    const drafts = new MailDrafts({
      db: database.db,
      changed: () => undefined,
    });
    const kept = new MailOutbox({
      db: database.db,
      mail,
      send: sendWithSmtp,
      files: () => Promise.resolve([]),
      drafts,
    });
    const draft = drafts.save(
      { to: 'ann@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hello' },
      { writtenBy: 'Claude Code' },
    );
    const asked = {
      to: ['ann@example.com'],
      ...nobody,
      subject: 'Hi',
      text: 'Hello',
      draftId: draft.id,
    };
    await expect(kept.sendNew(asked)).rejects.toThrow(/No mail account/);
    expect(drafts.list()).toHaveLength(1);
    await mail.connect(login());
    await kept.sendNew(asked);
    expect(smtp.received).toHaveLength(1);
    expect(drafts.list()).toEqual([]);
  });

  it('sends nothing without an account', async () => {
    await expect(
      outbox.sendNew({
        to: ['ann@example.com'],
        ...nobody,
        subject: '',
        text: 'Hi',
      }),
    ).rejects.toThrow(/No mail account/);
    expect(smtp.received).toEqual([]);
  });
});
