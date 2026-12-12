import {
  MAIL_FOLDER_PAGE,
  type MailFolderInfo,
  type MailStatus,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { MailFolderBrowser, keepAfter } from './folders.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailMoves } from './moves.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

const raw = (subject: string, day = 1, from = 'Ann Lee <ann@example.com>') =>
  `From: ${from}\nTo: ${USER}\nSubject: ${subject}\nDate: ${String(day).padStart(2, '0')} Nov 2026 09:00:00 +0000\nMessage-ID: <${subject.replaceAll(' ', '-')}@example.com>\n\nAbout ${subject}\n`;

let database: OpenedDatabase;
let server: ImapStandIn;
let started = false;
let mail: Mail;
let browser: MailFolderBrowser;
let moves: MailMoves;
let statuses: MailStatus[];

async function setUp(fill: (server: ImapStandIn) => void = () => undefined) {
  database = openDatabase(':memory:');
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw: raw('In the inbox', 20) }],
    folders: [
      { name: 'Drafts', use: '\\Drafts' },
      { name: 'Sent', use: '\\Sent' },
      { name: 'Trash', use: '\\Trash' },
      { name: 'Archive', use: '\\Archive' },
      { name: 'Projects' },
      { name: 'Projects/Cave' },
      { name: 'Shared', noselect: true },
    ],
  });
  started = true;
  fill(server);
  statuses = [];
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: (status) => statuses.push(status),
  });
  browser = new MailFolderBrowser({ db: database.db, mail });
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

afterEach(async () => {
  // keepAfter's tests start no server.
  if (!started) return;
  started = false;
  await mail.close();
  await server.close();
  database.close();
});

const folder = (name: string): MailFolderInfo => {
  const found = mail.folders().find((each) => each.name === name);
  if (!found) throw new Error(`no folder ${name}`);
  return found;
};

const subjects = (name: string) =>
  mail.list(folder(name).key).map((row) => row.subject);

const fillArchive = (count: number) => (server: ImapStandIn) => {
  for (let at = 1; at <= count; at += 1)
    server.add({ raw: raw(`Old ${at}`, 1 + (at % 28)) }, 'Archive');
};

describe('keepAfter', () => {
  it('starts with a page and adds one per press while the server has more', () => {
    expect(keepAfter({ keep: 0, total: 30 }, false)).toBe(MAIL_FOLDER_PAGE);
    expect(keepAfter({ keep: 100, total: 250 }, true)).toBe(200);
    expect(keepAfter({ keep: 200, total: 150 }, true)).toBe(200);
    expect(keepAfter({ keep: 4_950, total: 90_000 }, true)).toBe(5_000);
  });
});

describe('MailFolderBrowser', () => {
  it('lists the account’s folders, well-known ones first, nested ones under their parent', async () => {
    await setUp((server) => {
      server.add({ raw: raw('Unread one'), seen: false }, 'Archive');
      server.add({ raw: raw('Read one'), seen: true }, 'Archive');
    });
    const listed = mail.folders();
    expect(listed.map((each) => [each.name, each.role, each.depth])).toEqual([
      ['Inbox', 'inbox', 0],
      ['Drafts', 'drafts', 0],
      ['Sent', 'sent', 0],
      ['Archive', 'archive', 0],
      ['Trash', 'trash', 0],
      ['Projects', null, 0],
      ['Cave', null, 1],
      ['Shared', null, 0],
    ]);
    expect(folder('Shared').selectable).toBe(false);
    expect(folder('Archive')).toMatchObject({ unread: 1, total: 2, listed: 0 });
    expect(folder('Inbox')).toMatchObject({ key: 'inbox', unread: 1 });
  });

  it('pages a large folder in, newest first, and says how far it got', async () => {
    await setUp(fillArchive(250));
    const archive = folder('Archive');
    expect(await browser.open(archive.id)).toEqual({ listed: 100, total: 250 });
    expect(subjects('Archive')).toHaveLength(100);
    expect(subjects('Archive')).toContain('Old 250');
    expect(subjects('Archive')).not.toContain('Old 1');
    // The status said how far it got, then that it was done.
    expect(statuses.some((status) => status.loading?.of === 100)).toBe(true);
    expect(statuses.at(-1)?.loading).toBeUndefined();
    expect(await browser.open(archive.id, true)).toEqual({
      listed: 200,
      total: 250,
    });
    expect(await browser.open(archive.id, true)).toEqual({
      listed: 250,
      total: 250,
    });
    expect(subjects('Archive')).toContain('Old 1');
    // Opening it again keeps what was paged in.
    expect(await browser.open(archive.id)).toEqual({ listed: 250, total: 250 });
  });

  it('follows the server: new mail in, gone mail out, a deleted folder forgotten', async () => {
    await setUp((server) => {
      server.add({ raw: raw('First') }, 'Projects/Cave');
      server.add({ raw: raw('Second') }, 'Projects/Cave');
    });
    const cave = folder('Cave');
    await browser.open(cave.id);
    expect(subjects('Cave').sort()).toEqual(['First', 'Second']);
    server.remove(1, 'Projects/Cave');
    server.add({ raw: raw('Third') }, 'Projects/Cave');
    await browser.open(cave.id);
    expect(subjects('Cave').sort()).toEqual(['Second', 'Third']);
    server.dropFolder('Projects/Cave');
    await mail.sync();
    expect(mail.folders().map((each) => each.name)).not.toContain('Cave');
    expect(mail.list(cave.key)).toEqual([]);
    await expect(browser.open(cave.id)).rejects.toThrow('no longer on');
  });

  it('opens a folder’s conversation, reads it and counts it read', async () => {
    await setUp((server) => {
      server.add({ raw: raw('Plans'), seen: false }, 'Projects');
    });
    const projects = folder('Projects');
    await browser.open(projects.id);
    const [row] = mail.list(projects.key);
    if (!row) throw new Error('not listed');
    const opened = mail.conversation(row.id);
    expect(opened.folder).toBe(projects.key);
    expect(opened.replyTo).toBe(row.id);
    expect(folder('Projects').unread).toBe(0);
    const body = await mail.get(row.id, true);
    expect(body.text).toContain('About Plans');
    await browser.open(projects.id);
    expect(server.messages('Projects')[0]?.seen).toBe(true);
    expect(server.messages()[0]?.seen).toBe(false);
    server.setSeen(1, false, 'Projects');
    await browser.open(projects.id);
    expect(mail.list(projects.key)[0]?.seen).toBe(false);
    expect(folder('Projects').unread).toBe(1);
  });

  it('moves a conversation from a folder to the inbox and back with undo', async () => {
    await setUp((server) => {
      server.add({ raw: raw('Filed away') }, 'Archive');
    });
    const archive = folder('Archive');
    await browser.open(archive.id);
    const [row] = mail.list(archive.key);
    if (!row) throw new Error('not listed');
    const before = folder('Archive');
    const moved = await moves.move(row.id, { folder: folder('Inbox').id });
    expect(moved).toMatchObject({ folder: 'Inbox', undoable: true, moved: 1 });
    // The counts follow at once, before the next listing.
    expect(folder('Archive')).toMatchObject({
      total: before.total - 1,
      unread: before.unread - 1,
    });
    expect(server.messages('Archive')).toEqual([]);
    expect(server.messages().map((m) => m.subject)).toContain('Filed away');
    expect(mail.list(archive.key)).toEqual([]);
    const back = await moves.undo(row.id);
    expect(server.messages('Archive').map((m) => m.subject)).toEqual([
      'Filed away',
    ]);
    expect(back.id).not.toBeNull();
    expect(subjects('Archive')).toEqual(['Filed away']);
    expect(folder('Archive')).toMatchObject({
      total: before.total,
      unread: before.unread,
    });
  });

  it('moves inbox mail into one of the user’s folders, and refuses its own folder', async () => {
    await setUp();
    const [row] = mail.list();
    if (!row) throw new Error('not listed');
    await expect(
      moves.move(row.id, { folder: folder('Inbox').id }),
    ).rejects.toThrow('in Inbox already');
    await moves.move(row.id, { folder: folder('Cave').id });
    expect(server.messages('Projects/Cave').map((m) => m.subject)).toEqual([
      'In the inbox',
    ]);
    await browser.open(folder('Cave').id);
    expect(subjects('Cave')).toEqual(['In the inbox']);
  });

  it('marks a folder’s conversation unread on the server too', async () => {
    await setUp((server) => {
      server.add({ raw: raw('Seen it'), seen: true }, 'Archive');
    });
    await browser.open(folder('Archive').id);
    const [row] = mail.list(folder('Archive').key);
    if (!row) throw new Error('not listed');
    mail.markConversation(row.id, false);
    await mail.sync();
    expect(server.messages('Archive')[0]?.seen).toBe(false);
    expect(mail.list(folder('Archive').key)[0]?.seen).toBe(false);
  });

  it('finds messages of every opened folder in search, marked with the folder', async () => {
    await setUp((server) => {
      server.add({ raw: raw('Cave survey') }, 'Archive');
    });
    expect(mail.search({ query: 'cave', limit: 5 })).toEqual([]);
    await browser.open(folder('Archive').id);
    const [hit] = mail.search({ query: 'cave', limit: 5 });
    expect(hit).toMatchObject({ subject: 'Cave survey', place: 'Archive' });
    const [inbox] = mail.search({ query: 'inbox', limit: 5 });
    expect(inbox).toMatchObject({ folder: 'inbox', place: null });
  });

  it('opens the Inbox copy once and keeps another message with the same subject', async () => {
    const original = raw('In the inbox', 20);
    await setUp((server) => {
      server.add(
        { raw: original.replace('<In-the-inbox@', '<other@') },
        'Archive',
      );
      server.add({ raw: original }, 'Archive');
    });
    await browser.open(folder('Archive').id);
    const hits = mail.search({ query: 'inbox', limit: 5 });
    expect(hits).toHaveLength(2);
    const inbox = hits.find((hit) => hit.folder === 'inbox');
    if (!inbox) throw new Error('Inbox copy missing');
    expect(inbox.place).toBeNull();
    expect(mail.conversation(inbox.id).folder).toBe('inbox');
    expect((await mail.get(inbox.id, true)).text).toContain(
      'About In the inbox',
    );
  });

  it('refuses a folder that only holds others, or one that is gone', async () => {
    await setUp();
    await expect(browser.open(folder('Shared').id)).rejects.toThrow(
      'only holds other folders',
    );
    await expect(browser.open(123_456)).rejects.toThrow('no longer on');
  });
});
