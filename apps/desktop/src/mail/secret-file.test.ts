import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretFile } from './secret-file.ts';

/** Stands in for the OS: reversible, but never the plain text on disk. */
const box = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (plain: string) => Buffer.from(plain).reverse(),
  decryptString: (encrypted: Buffer) =>
    Buffer.from(encrypted).reverse().toString(),
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-secret-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('SecretFile', () => {
  it('keeps a secret encrypted and reads it back', () => {
    const file = join(dir, 'nested', 'mail-password');
    const secret = new SecretFile(file, box());
    expect(secret.get()).toBeUndefined();
    secret.set('app-password');
    expect(readFileSync(file).toString()).not.toContain('app-password');
    expect(secret.get()).toBe('app-password');
    secret.set(null);
    expect(secret.get()).toBeUndefined();
  });

  it('refuses to store a secret it cannot encrypt', () => {
    const secret = new SecretFile(join(dir, 'mail-password'), box(false));
    expect(() => secret.set('app-password')).toThrow(/securely/);
  });
});
