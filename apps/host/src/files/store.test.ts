import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { sniffImageType, MAX_UPLOAD_BYTES } from '@ariadne/contracts';
import { FileStore } from './store.ts';

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13,
]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1,
]);

describe('sniffImageType', () => {
  it('recognises image types by their first bytes', () => {
    expect(sniffImageType(PNG)).toBe('image/png');
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      'image/jpeg',
    );
    expect(sniffImageType(new TextEncoder().encode('GIF89a'))).toBe(
      'image/gif',
    );
    expect(sniffImageType(WEBP)).toBe('image/webp');
    expect(
      sniffImageType(new TextEncoder().encode('<svg onload=alert(1)>')),
    ).toBeUndefined();
  });
});

describe('FileStore', () => {
  let database: OpenedDatabase;
  let store: FileStore;
  beforeEach(() => {
    database = openDatabase(':memory:');
    store = new FileStore(database.db);
  });
  afterEach(() => database.close());

  it('stores and returns an image, once per distinct content', () => {
    const id = store.put('image/png', PNG);
    expect(store.put('image/png', PNG)).toBe(id);
    expect(store.read(id, 0, 100)).toEqual({
      type: 'image/png',
      size: PNG.length,
      data: PNG,
    });
    expect(store.put('image/webp', WEBP)).not.toBe(id);
  });

  it('refuses bytes that are not the stated type', () => {
    expect(() => store.put('image/jpeg', PNG)).toThrow(/Not a valid/);
    expect(() =>
      store.put('image/png', new TextEncoder().encode('<html>')),
    ).toThrow();
  });

  it('refuses empty and oversized files', () => {
    expect(() => store.put('image/png', new Uint8Array())).toThrow();
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    expect(() => store.put('image/png', big)).toThrow(/too large/);
  });

  it('reports a missing file', () => {
    expect(() => store.read(crypto.randomUUID(), 0, 1)).toThrow(/not found/);
    expect(store.info(crypto.randomUUID())).toBeUndefined();
  });

  it('stores any file, typed by its bytes and not its name', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 report');
    const zip = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    const stored = store.store(pdf);
    expect(stored).toEqual({
      id: expect.any(String),
      type: 'application/pdf',
      size: pdf.length,
    });
    expect(store.store(pdf)).toEqual(stored);
    expect(store.info(stored.id)).toEqual(stored);
    expect(store.store(zip).type).toBe('application/octet-stream');
    // An image stored as a file gets its image type, and keeps one row.
    const asFile = store.store(PNG);
    expect(asFile.type).toBe('image/png');
    expect(store.put('image/png', PNG)).toBe(asFile.id);
  });

  it('reads a file in parts, stopping at its end', () => {
    const bytes = new TextEncoder().encode('%PDF-0123456789');
    const { id } = store.store(bytes);
    expect(new TextDecoder().decode(store.read(id, 5, 4).data)).toBe('0123');
    expect(new TextDecoder().decode(store.read(id, 13, 10).data)).toBe('89');
    expect(store.read(id, 15, 10)).toEqual({
      type: 'application/pdf',
      size: 15,
      data: new Uint8Array(),
    });
  });

  it('refuses files over the upload cap', () => {
    expect(() => store.store(new Uint8Array())).toThrow(/empty/);
    expect(() => store.store(new Uint8Array(MAX_UPLOAD_BYTES + 1))).toThrow(
      /too large/,
    );
  });

  it('keeps files in the workspace file across a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-files-'));
    try {
      const path = join(dir, 'workspace.sqlite');
      const first = openDatabase(path);
      const mp3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3]);
      const { id } = new FileStore(first.db).store(mp3);
      first.close();
      const again = openDatabase(path);
      const reopened = new FileStore(again.db);
      expect(reopened.info(id)).toEqual({ id, type: 'audio/mpeg', size: 9 });
      expect(reopened.read(id, 0, 100).data).toEqual(mp3);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('remembers files whose bytes were stored again a moment ago', () => {
    let clock = 1_000;
    const timed = new FileStore(database.db, () => clock);
    const { id } = timed.store(PNG);
    expect(timed.storedWithin(id, 60_000)).toBe(false);
    // The same bytes again keep the id, and count as just stored.
    expect(timed.store(PNG).id).toBe(id);
    expect(timed.storedWithin(id, 60_000)).toBe(true);
    clock += 60_000;
    expect(timed.storedWithin(id, 60_000)).toBe(false);
  });
});
