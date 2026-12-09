import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Electron's `safeStorage`, or a stand-in in tests. */
export interface SecretBox {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** A classic (`ghp_…`) or fine-grained (`github_pat_…`) GitHub token. */
export function isGitHubToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(gh[pousr]_[A-Za-z0-9]{30,251}|github_pat_[A-Za-z0-9_]{30,251})$/.test(
      value,
    )
  );
}

/**
 * The GitHub token that lets the app read releases of a private repository.
 * Kept encrypted with the OS (DPAPI on Windows) in the app's own data folder,
 * never in the host's database: only the update flow in the main process
 * needs it.
 */
export class UpdateTokenStore {
  readonly #file: string;
  readonly #box: SecretBox;

  constructor(file: string, box: SecretBox) {
    this.#file = file;
    this.#box = box;
  }

  /** The stored token, or undefined when none is stored or it cannot be read. */
  get(): string | undefined {
    let encrypted: Buffer;
    try {
      encrypted = readFileSync(this.#file);
    } catch {
      return undefined;
    }
    try {
      const token = this.#box.decryptString(encrypted);
      return isGitHubToken(token) ? token : undefined;
    } catch {
      return undefined;
    }
  }

  has(): boolean {
    return this.get() !== undefined;
  }

  /** Stores a token, or removes it with null. */
  set(token: string | null): void {
    if (token === null) {
      rmSync(this.#file, { force: true });
      return;
    }
    if (!isGitHubToken(token)) throw new Error('That is not a GitHub token.');
    if (!this.#box.isEncryptionAvailable()) {
      throw new Error('This computer cannot store the token securely.');
    }
    mkdirSync(dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, this.#box.encryptString(token), { mode: 0o600 });
  }
}
