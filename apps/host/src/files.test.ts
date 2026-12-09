import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { sniffImageType } from '@ariadne/contracts';
import { FileStore } from './files.ts';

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
    expect(store.get(id)).toEqual({ type: 'image/png', data: PNG });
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
    expect(() => store.get(crypto.randomUUID())).toThrow(/not found/);
  });
});
