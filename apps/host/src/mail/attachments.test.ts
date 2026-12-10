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

/** One base64 part of a multipart/mixed message with boundary `b`. */
const part = (headers: string, body: Buffer) =>
  `--b\r\n${headers}\r\nContent-Transfer-Encoding: base64\r\n\r\n${body
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n')}\r\n`;

/** An attached file's part. */
const file = (type: string, name: string, body: Buffer) =>
  part(
    `Content-Type: ${type}\r\nContent-Disposition: attachment; filename="${name}"`,
    body,
  );

/** A message with some text, then `parts`. */
function message(parts: string[], subject = 'Files'): string {
  return [
    `From: Ann Lee <ann@example.com>\r\nTo: ${USER}\r\nSubject: ${subject}\r\n`,
    'Date: Mon, 07 Dec 2026 09:00:00 +0000\r\nMessage-ID: <files@example.com>\r\n',
    'MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n',
    '--b\r\nContent-Type: text/plain\r\n\r\nSee attached.\r\n',
    ...parts,
    '--b--\r\n',
  ].join('');
}

/** A message with a picture shown inside it and two attached files. */
function withFiles(subject: string): string {
  return message(
    [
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
    ],
    subject,
  );
}

let database: OpenedDatabase;
let server: ImapStandIn;
let mail: Mail;
let pages: PageStore;
let attachments: MailAttachments;

async function setUp(raw = withFiles('Files'), noStructure = false) {
  database = openDatabase(':memory:');
  server = await startImapStandIn({
    user: USER,
    password: PASSWORD,
    messages: [{ raw, seen: false, noStructure }],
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

  it('reads an attachment in parts, fetching only its own part once', async () => {
    const id = await setUp();
    const fetches = vi.spyOn(mail, 'act');
    const first = await attachments.read({ id, index: 0 }, 0, 10);
    const rest = await attachments.read({ id, index: 0 }, 10, 1_000);
    expect(first.size).toBe(PDF.length);
    expect(Buffer.concat([first.data, rest.data])).toEqual(PDF);
    expect(fetches).toHaveBeenCalledTimes(1);
    expect((await attachments.read({ id, index: 1 }, 0, 100)).data).toEqual(
      NOTES,
    );
    expect(fetches).toHaveBeenCalledTimes(2);
    // Never the whole message: the PDF is section 3, the notes section 4.
    const bodies = server.fetches.filter((query) =>
      /BODY\.PEEK\[\d/.test(query),
    );
    expect(bodies).toEqual([
      expect.stringMatching(/^\(UID BODY\.PEEK\[3\]<0\.\d+>\)$/),
      expect.stringMatching(/^\(UID BODY\.PEEK\[4\]<0\.\d+>\)$/),
    ]);
    // Past the end there is nothing more, whatever was asked.
    expect(
      (await attachments.read({ id, index: 1 }, NOTES.length, 10)).data.length,
    ).toBe(0);
  });

  it('lists every file of a message too large to read, and opens one without the other', async () => {
    const big = (fill: number) => Buffer.alloc(10 * 1024 * 1024 + fill, fill);
    const [one, two] = [big(1), big(2)];
    const id = await setUp(
      message([
        file('application/pdf', 'one.pdf', one),
        file('application/pdf', 'two.pdf', two),
      ]),
    );
    const opened = await mail.get(id);
    expect(opened.truncated).toBe(true);
    expect(opened.attachments).toEqual([
      { name: 'one.pdf', size: 10 * 1024 * 1024 + 1 },
      { name: 'two.pdf', size: 10 * 1024 * 1024 + 2 },
    ]);
    server.fetches.length = 0;
    const read = await attachments.read({ id, index: 1 }, 0, 1_000);
    expect(read.size).toBe(two.length);
    expect(read.data).toEqual(two.subarray(0, 1_000));
    const bodies = server.fetches.filter((query) =>
      /BODY\.PEEK\[\d/.test(query),
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatch(/^\(UID BODY\.PEEK\[3\]<0\.\d+>\)$/);
  });

  it('still opens a message whose structure the server leaves out, with no files', async () => {
    const id = await setUp(withFiles('No structure'), true);
    const opened = await mail.get(id);
    expect(opened.text).toContain('See attached.');
    expect(opened.attachments).toEqual([]);
  });

  it('decodes a quoted-printable attachment', async () => {
    const id = await setUp(
      message([
        '--b\r\nContent-Type: text/csv\r\nContent-Disposition: attachment; filename="caf\u00e9.csv"\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\ncaf=C3=A9;=3D1\r\nlong =\r\nline\r\n',
      ]),
    );
    expect((await attachments.read({ id, index: 0 }, 0, 100)).data).toEqual(
      Buffer.from('café;=1\r\nlong line'),
    );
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
