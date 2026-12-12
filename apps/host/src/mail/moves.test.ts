import type { MailSignIn } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from '../tasks/store.ts';
import { openImapSession } from './imap.ts';
import {
  startImapStandIn,
  type ImapStandIn,
  type ImapStandInOptions,
} from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { MailMoves, UNDO_FOR_MS } from './moves.ts';
import { MailStore } from './store.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';

const raw = (subject: string, messageId: string) =>
  `From: Ann Lee <ann@example.com>\nTo: ${USER}\nSubject: ${subject}\nDate: Mon, 07 Dec 2026 09:00:00 +0000\nMessage-ID: ${messageId}\n\nHello\n`;

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
let moves: MailMoves;
let clock: number;
let changes: number;

async function setUp(
  options: Partial<ImapStandInOptions> = {},
  signIn: MailSignIn = 'password',
) {
  database = openDatabase(':memory:');
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [
      { raw: raw('Older', '<older@example.com>'), seen: false },
      { raw: raw('Newer', '<newer@example.com>'), seen: false },
    ],
    ...options,
  });
  changes = 0;
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    changed: () => (changes += 1),
  });
  clock = 1_000_000;
  moves = new MailMoves({ db: database.db, mail, now: () => clock });
  await mail.connect({
    account: {
      host: '127.0.0.1',
      port: server.port,
      user: USER,
      smtp: null,
      signIn,
    },
    secret: PASSWORD,
  });
}

const idOf = (subject: string) => {
  const found = mail.list().find((message) => message.subject === subject);
  if (!found) throw new Error(`${subject} is not listed`);
  return found.id;
};
const subjects = (folder?: string) =>
  server.messages(folder).map((message) => message.subject);

afterEach(async () => {
  await mail.close();
  await server.close();
  database.close();
});

describe('MailMoves', () => {
  it('archives a message into the Archive folder, and undo brings it back as it was', async () => {
    await setUp();
    const id = idOf('Older');
    await mail.get(id);
    const store = new MailStore(database.db);
    store.setDraft(id, 'Half a reply', {
      kind: 'replyAll',
      to: 'ann@example.com',
      cc: 'bo@example.com',
      bcc: '',
    });

    expect(await moves.move(id, 'archive')).toEqual({
      folder: 'Archive',
      undoable: true,
      moved: 1,
      left: 0,
    });
    expect(subjects()).toEqual(['Newer']);
    expect(server.messages('Archive')).toMatchObject([
      { subject: 'Older', seen: true },
    ]);
    expect(mail.list().map((m) => m.subject)).toEqual(['Newer']);
    expect(changes).toBeGreaterThan(0);

    expect(await moves.undo(id)).toEqual({ id });
    expect(subjects()).toEqual(['Newer', 'Older']);
    expect(subjects('Archive')).toEqual([]);
    expect(store.find(id)).toMatchObject({
      draft: 'Half a reply',
      draftHead: { kind: 'replyAll', cc: 'bo@example.com' },
    });
    // A check keeps it under its new UID, which sorts it first on the same date.
    await mail.sync();
    expect(mail.list().map((m) => m.subject)).toEqual(['Older', 'Newer']);
    expect(idOf('Older')).toBe(id);
    await expect(moves.undo(id)).rejects.toThrow('can no longer be undone');
  });

  it('works the same for a Microsoft account signed in over XOAUTH2', async () => {
    await setUp({}, 'microsoft');
    await moves.move(idOf('Newer'), 'archive');
    expect(subjects('Archive')).toEqual(['Newer']);
  });

  it('deletes into the Trash, never erasing, and undoes that', async () => {
    await setUp({ folders: [{ name: 'Deleted Items', use: '\\Trash' }] });
    const id = idOf('Newer');
    expect(await moves.move(id, 'trash')).toEqual({
      folder: 'Deleted Items',
      undoable: true,
      moved: 1,
      left: 0,
    });
    expect(subjects('Deleted Items')).toEqual(['Newer']);
    // Left unread on the server, as it was.
    expect(server.messages('Deleted Items')[0]?.seen).toBe(false);
    await moves.undo(id);
    expect(subjects()).toEqual(['Older', 'Newer']);
  });

  it('finds Trash and Archive by name when the server marks none', async () => {
    await setUp({
      folders: [{ name: 'Deleted Items' }, { name: 'Archive' }],
    });
    await moves.move(idOf('Newer'), 'trash');
    await moves.move(idOf('Older'), 'archive');
    expect(subjects('Deleted Items')).toEqual(['Newer']);
    expect(subjects('Archive')).toEqual(['Older']);
  });

  it('archives into All Mail on Gmail, and makes an Archive folder where there is none', async () => {
    await setUp({ folders: [{ name: '[Gmail]/All Mail', use: '\\All' }] });
    await moves.move(idOf('Newer'), 'archive');
    expect(subjects('[Gmail]/All Mail')).toEqual(['Newer']);
    await mail.close();
    await server.close();
    database.close();

    await setUp({ folders: [] });
    await moves.move(idOf('Newer'), 'archive');
    expect(server.folders()).toEqual(['Archive']);
    expect(subjects('Archive')).toEqual(['Newer']);
  });

  it('refuses to move on a server without MOVE, which would expunge', async () => {
    await setUp({ noMove: true });
    await expect(moves.move(idOf('Newer'), 'archive')).rejects.toThrow(
      'without erasing others',
    );
    expect(subjects()).toEqual(['Older', 'Newer']);
    expect(subjects('Archive')).toEqual([]);
  });

  it('leaves a message read elsewhere read on the server when a move fails', async () => {
    await setUp();
    await moves.move(idOf('Older'), 'archive');
    server.dropFolder('Archive');
    server.setSeen(2, true);
    await mail.sync();
    await expect(moves.move(idOf('Newer'), 'archive')).rejects.toThrow();
    expect(server.messages()).toEqual([
      expect.objectContaining({ subject: 'Newer', seen: true }),
    ]);
  });

  it('moves nothing when the inbox was renumbered since it was listed', async () => {
    await setUp();
    server.renumber();
    await expect(moves.move(idOf('Newer'), 'archive')).rejects.toThrow(
      'The inbox changed on the server',
    );
    expect(subjects('Archive')).toEqual([]);
  });

  it('keeps the inbox open after an undo whose folder went away', async () => {
    await setUp({ folders: [{ name: 'Archive', use: '\\Archive' }] });
    const id = idOf('Newer');
    await moves.move(id, 'archive');
    server.dropFolder('Archive');
    await expect(moves.undo(id)).rejects.toThrow();
    await mail.sync();
    expect(mail.status().state).toBe('ready');
    expect(mail.list().map((m) => m.subject)).toEqual(['Older']);
  });

  it('refuses to delete on an account without a Trash', async () => {
    await setUp({ folders: [{ name: 'Archive', use: '\\Archive' }] });
    await expect(moves.move(idOf('Newer'), 'trash')).rejects.toThrow(
      'no Trash folder',
    );
    expect(subjects()).toEqual(['Older', 'Newer']);
    expect(mail.list()).toHaveLength(2);
  });

  it('undoes by Message-ID when the server does not say where a message went', async () => {
    await setUp({ noUidPlus: true });
    const id = idOf('Older');
    await moves.move(id, 'archive');
    expect(subjects('Archive')).toEqual(['Older']);
    expect(await moves.undo(id)).toEqual({ id });
    expect(subjects()).toEqual(['Newer', 'Older']);
    await mail.sync();
    expect(mail.list().map((m) => m.subject)).toEqual(['Older', 'Newer']);
  });

  it('says so when the moved message has left the folder, and forgets old moves', async () => {
    await setUp({ folders: [{ name: 'Trash', use: '\\Trash' }] });
    const id = idOf('Newer');
    await moves.move(id, 'trash');
    const [trashed] = server.messages('Trash');
    server.remove(trashed?.uid ?? 0, 'Trash');
    await expect(moves.undo(id)).rejects.toThrow(
      'The message is no longer in Trash.',
    );
    await expect(moves.undo(id)).rejects.toThrow('can no longer be undone');

    const older = idOf('Older');
    await moves.move(older, 'trash');
    clock += UNDO_FOR_MS + 1;
    await expect(moves.undo(older)).rejects.toThrow('can no longer be undone');
    expect(subjects('Trash')).toEqual(['Older']);
  });

  it('marks a read message unread here and on the server', async () => {
    await setUp({
      messages: [{ raw: raw('Read', '<read@example.com>'), seen: true }],
    });
    const id = idOf('Read');
    expect(mail.list()[0]?.seen).toBe(true);
    mail.markConversation(id, false);
    await mail.sync();
    expect(mail.list()[0]?.seen).toBe(false);
    expect(server.messages()[0]?.seen).toBe(false);
  });

  it('refuses a message that is no longer listed', async () => {
    await setUp();
    await expect(moves.move(9999, 'archive')).rejects.toThrow(
      'no longer there',
    );
    expect(() => mail.markConversation(9999, false)).toThrow('no longer there');
  });
});
