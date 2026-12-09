import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { FileStore } from './files.ts';
import { isPublicAddress, LinkPreviewer, parseMeta } from './links.ts';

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

  const previewer = (allowPrivateAddresses: boolean) =>
    new LinkPreviewer({
      db: database.db,
      files: new FileStore(database.db),
      allowPrivateAddresses,
    });

  it('follows redirects, reads the page and stores its image', async () => {
    const files = new FileStore(database.db);
    const links = new LinkPreviewer({
      db: database.db,
      files,
      allowPrivateAddresses: true,
    });
    const preview = await links.preview(`${base}/moved`);
    expect(preview).toMatchObject({ url: `${base}/page`, title: 'Weaving' });
    expect(files.get(preview.image!).data).toEqual(new Uint8Array(PNG));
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

  it('never fetches this machine or private networks', async () => {
    const links = previewer(false);
    const preview = await links.preview(`${base}/page`);
    expect(preview.title).toBe('');
    expect(hits).toBe(0);
  });
});
