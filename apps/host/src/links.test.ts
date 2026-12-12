import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { FileStore } from './files/store.ts';
import { LinkPreviewer, parseMeta } from './links.ts';
import { isPublicAddress } from './web-fetch.ts';
import { typicalMsAsync } from '../../../test-fixtures/timing.ts';

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:192.168.0.1',
    '::ffff:7f00:1',
    '::ffff:8.8.8.8',
    'not-an-ip',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111'])(
    'allows %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );
});

describe('parseMeta', () => {
  it('prefers Open Graph tags and resolves the image address', () => {
    const meta = parseMeta(
      `<html><head><title>Plain &amp; simple</title>
        <meta content="Loom &amp; thread" property="og:title">
        <meta name='description' content='A page about looms'>
        <meta property="og:site_name" content="Weavers">
        <meta property="og:image" content="/img/cover.png">
      </head></html>`,
      'https://example.com/a/b',
    );
    expect(meta).toEqual({
      title: 'Loom & thread',
      description: 'A page about looms',
      siteName: 'Weavers',
      imageUrl: 'https://example.com/img/cover.png',
    });
  });

  it('falls back to the title tag and ignores odd image schemes', () => {
    const meta = parseMeta(
      '<title>\n  Just a title </title><meta property="og:image" content="javascript:x">',
      'https://example.com/',
    );
    expect(meta.title).toBe('Just a title');
    expect(meta.imageUrl).toBeUndefined();
  });
});

describe('LinkPreviewer', () => {
  let database: OpenedDatabase;
  let server: Server;
  let base: string;
  let hits = 0;

  beforeEach(async () => {
    database = openDatabase(':memory:');
    hits = 0;
    server = createServer((request, response) => {
      hits++;
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/page' }).end();
      } else if (request.url === '/page') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(
          '<meta property="og:title" content="Weaving"><meta property="og:image" content="/cover.png">',
        );
      } else if (request.url === '/cover.png') {
        response.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
      } else if (request.url === '/to-private') {
        const port = (server.address() as AddressInfo).port;
        response
          .writeHead(302, { location: `http://private.test:${port}/page` })
          .end();
      } else if (request.url === '/to-file') {
        response.writeHead(302, { location: 'file:///etc/passwd' }).end();
      } else if (request.url === '/big-image-page') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<meta property="og:image" content="/big.png">');
      } else if (request.url === '/big.png') {
        response.writeHead(200, { 'content-type': 'image/png' });
        response.end(Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]));
      } else if (request.url === '/slow-title') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('<title>'.repeat(70_000));
      } else if (request.url === '/file.pdf') {
        response
          .writeHead(200, { 'content-type': 'application/pdf' })
          .end('%PDF');
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    database.close();
    await new Promise((resolve) => server.close(resolve));
  });

  /** Every name resolves to this machine, where the test server runs. */
  const resolve = async () => [{ address: '127.0.0.1', family: 4 }];
  const previewer = (
    allowPrivate: boolean,
    files = new FileStore(database.db),
  ) =>
    new LinkPreviewer({
      db: database.db,
      files,
      resolve,
      ...(allowPrivate ? { allowAddress: () => true } : {}),
    });

  it('follows redirects, reads the page and stores its image', async () => {
    const files = new FileStore(database.db);
    const links = previewer(true, files);
    const preview = await links.preview(`${base}/moved`);
    expect(preview).toMatchObject({ url: `${base}/page`, title: 'Weaving' });
    expect(files.read(preview.image!, 0, 100).data).toEqual(
      new Uint8Array(PNG),
    );
  });

  it('reuses a fetched preview', async () => {
    const links = previewer(true);
    await links.preview(`${base}/page`);
    const before = hits;
    expect((await links.preview(`${base}/page`)).title).toBe('Weaving');
    expect(hits).toBe(before);
  });

  it('gives a plain card for non-HTML pages and missing pages', async () => {
    const links = previewer(true);
    for (const path of ['/file.pdf', '/missing']) {
      expect(await links.preview(`${base}${path}`)).toEqual({
        url: `${base}${path}`,
        title: '',
        description: '',
        siteName: '',
        image: null,
      });
    }
  });

  it('refuses a redirect to a host that resolves privately', async () => {
    const port = (server.address() as AddressInfo).port;
    const links = new LinkPreviewer({
      db: database.db,
      files: new FileStore(database.db),
      resolve,
      // Pretend public.test is public; private.test (same address) is not.
      allowAddress: (host) => host === 'public.test',
    });
    const preview = await links.preview(
      `http://public.test:${port}/to-private`,
    );
    expect(preview.title).toBe('');
    expect(hits).toBe(1);
  });

  it('checks the address the connection uses, not an earlier lookup', async () => {
    // A rebinding name answers differently each time. Whatever it answers
    // for the connection itself is what must be checked.
    const checked: string[] = [];
    let calls = 0;
    const links = new LinkPreviewer({
      db: database.db,
      files: new FileStore(database.db),
      resolve: async () => [
        { address: calls++ === 0 ? '127.0.0.1' : '93.184.216.34', family: 4 },
      ],
      allowAddress: (_host, address) => {
        checked.push(address);
        return isPublicAddress(address);
      },
    });
    const port = (server.address() as AddressInfo).port;
    await links.preview(`http://rebind.test:${port}/page`);
    expect(calls).toBe(1);
    expect(checked).toEqual(['127.0.0.1']);
    expect(hits).toBe(0);
  });

  it('refuses redirects to other schemes', async () => {
    expect((await previewer(true).preview(`${base}/to-file`)).title).toBe('');
  });

  it('skips a preview image larger than the file limit', async () => {
    const preview = await previewer(true).preview(`${base}/big-image-page`);
    expect(preview.image).toBeNull();
  });

  it('reads a title-bomb page quickly', async () => {
    expect(
      await typicalMsAsync(() => previewer(true).preview(`${base}/slow-title`)),
    ).toBeLessThan(1000);
  });

  it('never fetches this machine or private networks', async () => {
    const links = previewer(false);
    const preview = await links.preview(`${base}/page`);
    expect(preview.title).toBe('');
    expect(hits).toBe(0);
  });
});
