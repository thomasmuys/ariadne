import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { FileStore } from './store.ts';
import { FileUploads, MAX_OPEN_UPLOADS, UPLOAD_IDLE_MS } from './uploads.ts';

const text = (value: string) => Buffer.from(value, 'utf8');

describe('FileUploads', () => {
  let database: OpenedDatabase;
  let store: FileStore;
  let uploads: FileUploads;
  beforeEach(() => {
    database = openDatabase(':memory:');
    store = new FileStore(database.db);
    uploads = new FileUploads(store);
  });
  afterEach(() => database.close());

  it('stores a file sent in parts', () => {
    const upload = uploads.begin(12);
    uploads.append(upload, 0, text('%PDF-'));
    uploads.append(upload, 5, text('1.7 abc'));
    const stored = uploads.finish(upload);
    expect(stored).toMatchObject({ type: 'application/pdf', size: 12 });
    expect(store.read(stored.id, 0, 100).data).toEqual(
      new Uint8Array(text('%PDF-1.7 abc')),
    );
    expect(() => uploads.finish(upload)).toThrow(/not found/);
  });

  it('refuses a part out of order and drops the upload', () => {
    const upload = uploads.begin(10);
    uploads.append(upload, 0, text('abc'));
    expect(() => uploads.append(upload, 5, text('def'))).toThrow(/missing/);
    expect(() => uploads.append(upload, 3, text('def'))).toThrow(/not found/);
  });

  it('refuses more bytes than announced, and a short file', () => {
    const big = uploads.begin(3);
    expect(() => uploads.append(big, 0, text('abcd'))).toThrow(/larger/);
    const short = uploads.begin(3);
    uploads.append(short, 0, text('ab'));
    expect(() => uploads.finish(short)).toThrow(/missing/);
  });

  it('caps uploads open at once, and frees them when cleared', () => {
    for (let i = 0; i < MAX_OPEN_UPLOADS; i++) uploads.begin(1);
    expect(() => uploads.begin(1)).toThrow(/at once/);
    uploads.clear();
    expect(() => uploads.begin(1)).not.toThrow();
  });

  it('drops uploads left waiting, and ones the client cancels', () => {
    let now = 0;
    const timed = new FileUploads(store, () => now);
    const left = timed.begin(3);
    for (let i = 1; i < MAX_OPEN_UPLOADS; i++) timed.begin(3);
    now = UPLOAD_IDLE_MS + 1;
    // A window closed mid-upload doesn't block uploads for good.
    const next = timed.begin(3);
    expect(() => timed.append(left, 0, text('abc'))).toThrow(/not found/);
    timed.cancel(next);
    expect(() => timed.finish(next)).toThrow(/not found/);
  });
});
