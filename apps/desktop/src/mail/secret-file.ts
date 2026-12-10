import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Electron's `safeStorage`, or a stand-in in tests. */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/**
 * One secret, encrypted by the OS (DPAPI on Windows, the Keychain on macOS,
 * the desktop's secret service on Linux) in a file of the app's own data
 * folder. Nothing else can read it back as text.
 */
export class SecretFile {
  readonly #file: string;
  readonly #box: SecretBox;

  constructor(file: string, box: SecretBox) {
    this.#file = file;
    this.#box = box;
  }

  /** The secret, or undefined when none is stored or it cannot be read. */
  get(): string | undefined {
    try {
      return this.#box.decryptString(readFileSync(this.#file));
    } catch {
      // No file, or one this user's OS key cannot open: there is no secret.
      return undefined;
    }
  }

  /** Whether `set` can store a secret on this computer. */
  available(): boolean {
    return this.#box.isEncryptionAvailable();
  }

  /** Stores a secret, or removes it with null. */
  set(secret: string | null): void {
    if (secret === null) {
      rmSync(this.#file, { force: true });
      return;
    }
    if (!this.available())
      throw new Error('This computer cannot store the password securely.');
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, this.#box.encryptString(secret), { mode: 0o600 });
  }
}
