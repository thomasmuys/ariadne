import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DamagedBackup,
  decryptFile,
  encryptFile,
  HEADER_BYTES,
  WrongPassphrase,
} from './encryption.ts';

/** Cheap enough for tests; the header carries it to `decryptFile`. */
const CHEAP = { logN: 10, r: 8, p: 1 };

let dir: string;
let plain: string;
let sealed: string;
let opened: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-encryption-'));
  plain = join(dir, 'plain');
  sealed = join(dir, 'sealed');
  opened = join(dir, 'opened');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('encrypted backup files', () => {
  it('reads back what it wrote, and nothing of it shows in the file', async () => {
    // More than one read chunk (64 KiB), with a recognisable word in it.
    const content = Buffer.concat([
      Buffer.from('SQLite format 3\0 secret recipes '),
      Buffer.alloc(200_000, 7),
    ]);
    writeFileSync(plain, content);
    await encryptFile(plain, sealed, 'correct horse', CHEAP);

    const bytes = readFileSync(sealed);
    expect(bytes.length).toBe(content.length + HEADER_BYTES + 16);
    expect(bytes.includes('SQLite format 3')).toBe(false);
    expect(bytes.includes('secret recipes')).toBe(false);
    if (process.platform !== 'win32')
      expect(statSync(sealed).mode & 0o777).toBe(0o600);

    await decryptFile(sealed, opened, 'correct horse');
    expect(readFileSync(opened).equals(content)).toBe(true);
  });

  it('gives each file its own salt and nonce', async () => {
    writeFileSync(plain, 'the same workspace');
    await encryptFile(plain, sealed, 'correct horse', CHEAP);
    const again = join(dir, 'again');
    await encryptFile(plain, again, 'correct horse', CHEAP);
    expect(readFileSync(sealed).equals(readFileSync(again))).toBe(false);
  });

  it('takes the same passphrase composed differently', async () => {
    writeFileSync(plain, 'café');
    await encryptFile(plain, sealed, 'café au lait', CHEAP);
    await decryptFile(sealed, opened, 'café au lait');
    expect(readFileSync(opened, 'utf8')).toBe('café');
  });

  it('refuses a wrong passphrase before writing anything', async () => {
    writeFileSync(plain, 'workspace');
    await encryptFile(plain, sealed, 'correct horse', CHEAP);
    await expect(
      decryptFile(sealed, opened, 'battery staple'),
    ).rejects.toBeInstanceOf(WrongPassphrase);
    expect(() => statSync(opened)).toThrow();
  });

  it('refuses a file that was changed, cut short or is no backup', async () => {
    writeFileSync(plain, Buffer.alloc(1000, 1));
    await encryptFile(plain, sealed, 'correct horse', CHEAP);
    const bytes = readFileSync(sealed);

    const flipped = Buffer.from(bytes);
    flipped[HEADER_BYTES + 10] = (flipped[HEADER_BYTES + 10] ?? 0) ^ 1;
    writeFileSync(sealed, flipped);
    await expect(
      decryptFile(sealed, opened, 'correct horse'),
    ).rejects.toBeInstanceOf(DamagedBackup);

    writeFileSync(sealed, bytes.subarray(0, bytes.length - 100));
    await expect(
      decryptFile(sealed, opened, 'correct horse'),
    ).rejects.toBeInstanceOf(DamagedBackup);

    writeFileSync(sealed, Buffer.alloc(500, 0));
    await expect(
      decryptFile(sealed, opened, 'correct horse'),
    ).rejects.toBeInstanceOf(DamagedBackup);
  });

  it('refuses a header that asks scrypt for too much memory', async () => {
    writeFileSync(plain, 'workspace');
    await encryptFile(plain, sealed, 'correct horse', CHEAP);
    const bytes = readFileSync(sealed);
    // log2 N sits right after the name and the version.
    bytes[16] = 30;
    writeFileSync(sealed, bytes);
    await expect(decryptFile(sealed, opened, 'correct horse')).rejects.toThrow(
      'Unreasonable',
    );
    // Little memory, but minutes of work: log2 N 21, r 1, p 255.
    bytes.set([21, 1, 255], 16);
    writeFileSync(sealed, bytes);
    await expect(decryptFile(sealed, opened, 'correct horse')).rejects.toThrow(
      'Unreasonable',
    );
  });
});
