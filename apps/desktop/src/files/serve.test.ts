import { FILE_PART_BYTES, type StoredFileType } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { byteRange, fileResponse, type StoredFiles } from './serve.ts';

const ID = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const URL = `ariadne-file://files/${ID}`;

/** A file store stand-in holding one file. */
function store(bytes: Uint8Array, type: StoredFileType = 'audio/mpeg') {
  const reads: [number, number][] = [];
  const read: StoredFiles = {
    info: async (id) => {
      if (id !== ID) throw new Error('File not found');
      return { type, size: bytes.length };
    },
    read: async (id, offset, length) => {
      if (id !== ID) throw new Error('File not found');
      reads.push([offset, length]);
      return {
        type,
        size: bytes.length,
        data: bytes.slice(offset, offset + length),
      };
    },
  };
  return { read, reads };
}

/** Bytes counting up and wrapping at `wrap`, so a part out of place shows. */
function pattern(length: number, wrap: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = i % wrap;
  return bytes;
}

/**
 * Compares megabytes at once: `toEqual` walks them byte by byte and took
 * seconds.
 */
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(b);

const get = (headers: Record<string, string> = {}, url = URL) =>
  new Request(url, { headers });

describe('byteRange', () => {
  it('reads one range, an open end or a suffix', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(byteRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange('bytes=900-5000', 1000)).toEqual({
      start: 900,
      end: 999,
    });
    expect(byteRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
  });

  it('refuses ranges outside the file and anything else', () => {
    expect(byteRange('bytes=1000-', 1000)).toBeUndefined();
    expect(byteRange('bytes=5-2', 1000)).toBeUndefined();
    expect(byteRange('bytes=-', 1000)).toBeUndefined();
    expect(byteRange('bytes=-0', 1000)).toBeUndefined();
    expect(byteRange('bytes=0-1,5-6', 1000)).toBeUndefined();
    expect(byteRange('items=0-1', 1000)).toBeUndefined();
  });
});

describe('fileResponse', () => {
  it('serves a small file whole, as the type the host read', async () => {
    const { read } = store(
      new TextEncoder().encode('%PDF-1'),
      'application/pdf',
    );
    const response = await fileResponse(get(), read);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(await response.text()).toBe('%PDF-1');
    // The viewer's settings in the fragment don't change which file it is.
    const viewer = await fileResponse(get({}, `${URL}#navpanes=0`), read);
    expect(await viewer.text()).toBe('%PDF-1');
  });

  it('streams a large file part by part', async () => {
    const bytes = pattern(FILE_PART_BYTES * 2 + 10, 256);
    const { read, reads } = store(bytes);
    const response = await fileResponse(get(), read);
    expect(response.headers.get('content-length')).toBe(String(bytes.length));
    const body = new Uint8Array(await response.arrayBuffer());
    expect(same(body, bytes)).toBe(true);
    expect(reads).toEqual([
      [0, FILE_PART_BYTES],
      [FILE_PART_BYTES, FILE_PART_BYTES],
      [FILE_PART_BYTES * 2, 10],
    ]);
  });

  it('streams the whole range asked for, part by part', async () => {
    const bytes = pattern(FILE_PART_BYTES * 3, 251);
    const { read, reads } = store(bytes);
    const small = await fileResponse(get({ range: 'bytes=10-19' }), read);
    expect(small.status).toBe(206);
    expect(small.headers.get('content-range')).toBe(
      `bytes 10-19/${bytes.length}`,
    );
    expect(new Uint8Array(await small.arrayBuffer())).toEqual(
      bytes.slice(10, 20),
    );
    const open = await fileResponse(get({ range: 'bytes=5-' }), read);
    expect(open.headers.get('content-range')).toBe(
      `bytes 5-${bytes.length - 1}/${bytes.length}`,
    );
    expect(open.headers.get('content-length')).toBe(String(bytes.length - 5));
    expect(same(new Uint8Array(await open.arrayBuffer()), bytes.slice(5))).toBe(
      true,
    );
    // One small read to learn the size, then parts of at most a message each.
    expect(
      reads.slice(1).every(([, length]) => length <= FILE_PART_BYTES),
    ).toBe(true);
    const past = await fileResponse(
      get({ range: `bytes=${bytes.length}-` }),
      read,
    );
    expect(past.status).toBe(416);
    expect(past.headers.get('content-range')).toBe(`bytes */${bytes.length}`);
  });

  it('reads no further than the reader takes', async () => {
    const bytes = new Uint8Array(FILE_PART_BYTES * 3);
    const { read, reads } = store(bytes);
    const response = await fileResponse(get({ range: 'bytes=0-' }), read);
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    // The part taken and at most the one ahead of it.
    expect(reads.length).toBeLessThanOrEqual(2);
  });

  it('never serves files of unknown type, missing files or other URLs', async () => {
    const zip = store(
      Uint8Array.from([0x50, 0x4b, 3, 4]),
      'application/octet-stream',
    );
    expect((await fileResponse(get(), zip.read)).status).toBe(404);
    const { read } = store(new Uint8Array(4));
    const other = `ariadne-file://files/${crypto.randomUUID()}`;
    expect((await fileResponse(get({}, other), read)).status).toBe(404);
    expect((await fileResponse(get({}, `${URL}/../x`), read)).status).toBe(404);
    const post = new Request(URL, { method: 'POST', body: 'x' });
    expect((await fileResponse(post, read)).status).toBe(404);
  });
});
