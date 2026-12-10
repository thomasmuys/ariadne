import { FILE_NODE, fileUrl, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { FileStore } from '../files/store.ts';
import { PageStore } from '../pages.ts';
import { TaskStore } from '../tasks/store.ts';
import { MailAttachments } from './attachments.ts';
import { openImapSession } from './imap.ts';
import { startImapStandIn, type ImapStandIn } from './imap-stand-in.ts';
import { Mail } from './mail.ts';
import { sendWithSmtp } from './smtp.ts';

const USER = 'me@example.com';
const PASSWORD = 'app pass 1';
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n',
);
const NOTES = Buffer.from('Plain notes\n');

/** A message with a picture shown inside it and two attached files. */
function withFiles(subject: string): string {
  const part = (headers: string, body: Buffer) =>
    `--b\r\n${headers}\r\nContent-Transfer-Encoding: base64\r\n\r\n${body
      .toString('base64')
      .replace(/(.{76})/g, '$1\r\n')}\r\n`;
  return [
    `From: Ann Lee <ann@example.com>\r\nTo: ${USER}\r\nSubject: ${subject}\r\n`,
    'Date: Mon, 07 Dec 2026 09:00:00 +0000\r\nMessage-ID: <files@example.com>\r\n',
    'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n',
    '--b\r\nContent-Type: text/plain\r\n\r\nSee attached.\r\n',
    part(
      'Content-Type: image/png\r\nContent-Disposition: inline; filename="logo.png"\r\nContent-ID: <logo>',
      Buffer.from('not shown'),
    ),
    part(
      'Content-Type: application/pdf\r\nContent-Disposition: attachment; filename="Report\r\n Q4.pdf"',
      PDF,
    ),
    part(
      'Content-Type: text/plain\r\nContent-Disposition: attachment; filename="notes.txt"',
      NOTES,
    ),
    '--b--\r\n',
  ].join('');
}

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
let pages: PageStore;
let attachments: MailAttachments;

async function setUp(raw = withFiles('Files')) {
  database = openDatabase(':memory:');
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw, seen: false }],
  });
  mail = new Mail({
    db: database.db,
    tasks: new TaskStore(database.db),
    open: openImapSession,
    send: sendWithSmtp,
    changed: () => undefined,
  });
  pages = new PageStore(database.db);
  attachments = new MailAttachments({
    db: database.db,
    mail,
    files: new FileStore(database.db),
    pages,
  });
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
  const id = mail.list()[0]?.id;
  if (id === undefined) throw new Error('No message listed');
  return id;
}

function fileBlocks(pageId: string): Record<string, unknown>[] {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, pages.load(pageId));
    return doc
      .getXmlFragment(PAGE_CONTENT_FIELD)
      .toArray()
      .filter(
        (node): node is Y.XmlElement =>
          node instanceof Y.XmlElement && node.nodeName === FILE_NODE,
      )
      .map((node) => node.getAttributes());
  } finally {
    doc.destroy();
  }
}

afterEach(async () => {
  attachments.close();
  await mail.close();
  await server.close();
  database.close();
});

describe('MailAttachments', () => {
  it('lists the attached files in the reader, leaving out pictures shown inside', async () => {
    const id = await setUp();
    const message = await mail.get(id);
    expect(message.attachments).toEqual([
      { name: 'Report Q4.pdf', size: PDF.length },
      { name: 'notes.txt', size: NOTES.length },
    ]);
  });

  it('reads an attachment in parts, fetching the message once', async () => {
    const id = await setUp();
    const fetches = vi.spyOn(mail, 'act');
    const first = await attachments.read({ id, index: 0 }, 0, 10);
    const rest = await attachments.read({ id, index: 0 }, 10, 1_000);
    expect(first.size).toBe(PDF.length);
    expect(Buffer.concat([first.data, rest.data])).toEqual(PDF);
    expect((await attachments.read({ id, index: 1 }, 0, 100)).data).toEqual(
      NOTES,
    );
    expect(fetches).toHaveBeenCalledTimes(1);
    // Past the end there is nothing more, whatever was asked.
    expect(
      (await attachments.read({ id, index: 1 }, NOTES.length, 10)).data.length,
    ).toBe(0);
  });

  it('adds an attachment to the end of a page as a file block', async () => {
    const id = await setUp();
    const page = pages.create(null, 'Reports');
    const stored = await attachments.addToPage({ id, index: 0 }, page.id);
    expect(stored).toMatchObject({ type: 'application/pdf', size: PDF.length });
    expect(fileBlocks(page.id)).toEqual([
      {
        src: fileUrl(stored.id),
        name: 'Report Q4.pdf',
        type: 'application/pdf',
        size: PDF.length,
      },
    ]);
  });

  it('refuses an attachment that is not there, and a page that is gone', async () => {
    const id = await setUp();
    await expect(attachments.read({ id, index: 2 }, 0, 10)).rejects.toThrow(
      'not in the message',
    );
    await expect(
      attachments.addToPage(
        { id, index: 0 },
        '00000000-0000-4000-8000-000000000000',
      ),
    ).rejects.toThrow();
    await expect(
      attachments.read({ id: id + 1, index: 0 }, 0, 10),
    ).rejects.toThrow('no longer in the inbox');
  });

  it('refuses an empty attachment', async () => {
    const id = await setUp(
      withFiles('Empty').replace(
        PDF.toString('base64').replace(/(.{76})/g, '$1\r\n'),
        '',
      ),
    );
    await expect(attachments.read({ id, index: 0 }, 0, 10)).rejects.toThrow(
      'Report Q4.pdf is empty.',
    );
  });

  it('fetches again once the message is gone from the server', async () => {
    const id = await setUp();
    await attachments.read({ id, index: 0 }, 0, 10);
    attachments.close();
    server.remove(server.messages()[0]?.uid ?? 0);
    await expect(attachments.read({ id, index: 0 }, 0, 10)).rejects.toThrow(
      'no longer in the inbox',
    );
  });
});
