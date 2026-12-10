import { MailLogin, type MailStatus } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';

/** What mail credentials use of the host connection. */
export type MailHost = Pick<HostClient, 'call' | 'onState'>;

/** Where the app password is kept: the OS keychain, or a stand-in in tests. */
export interface PasswordStore {
  get(): string | undefined;
  available(): boolean;
  set(secret: string | null): void;
}

/**
 * The app password's way from the user to the host. Main keeps it
 * encrypted by the OS and hands it to the host on every connect, so the
 * workspace database, backups and logs never hold it.
 */
export class MailCredentials {
  readonly #host: MailHost;
  readonly #passwords: PasswordStore;
  /** Bumped by every disconnect, so a sign-in that ends after one keeps nothing. */
  #disconnects = 0;

  constructor(host: MailHost, passwords: PasswordStore) {
    this.#host = host;
    this.#passwords = passwords;
  }

  /** Hands the stored password to the host each time it connects. */
  follow(): void {
    this.#host.onState((state) => {
      if (state.status !== 'connected') return;
      const password = this.#passwords.get();
      if (password === undefined) return;
      this.#host.call('mail.unlock', { password }).catch((error: unknown) => {
        // The host has no account (a restored backup, say): the mail view
        // asks to connect again, and the password goes with the next one.
        console.warn('[mail] could not unlock the account', error);
      });
    });
  }

  /** Signs in on the host first, then keeps the password that worked. */
  async connect(input: unknown): Promise<MailStatus> {
    const login = MailLogin.parse(input);
    if (!this.#passwords.available())
      throw new Error('This computer cannot store the password securely.');
    const disconnects = this.#disconnects;
    const status = await this.#host.call('mail.connect', login);
    if (disconnects !== this.#disconnects)
      throw new Error('The account was disconnected while signing in.');
    this.#passwords.set(login.password);
    return status;
  }

  async disconnect(): Promise<MailStatus> {
    this.#disconnects += 1;
    this.#passwords.set(null);
    return this.#host.call('mail.disconnect');
  }
}
