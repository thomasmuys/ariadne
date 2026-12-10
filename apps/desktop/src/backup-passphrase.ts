import { BackupPassphrase, type BackupStatus } from '@ariadne/contracts';
import type { HostClient } from './host-client.ts';
import type { SecretStore } from './mail/credentials.ts';

/** What the backup passphrase uses of the host connection. */
export type PassphraseHost = Pick<HostClient, 'call' | 'onState'>;

const NO_KEYCHAIN =
  'This computer cannot store the passphrase securely, so backups stay unencrypted.';

/**
 * The passphrase that encrypts backups, on its way from the user to the
 * host. Main keeps it encrypted by the OS and hands it to the host at every
 * connect, so the workspace and its backups never hold it (DECISIONS.md
 * 2026-12-10). Calls to the host go one after another, so a connect that
 * sends the stored passphrase never lands after a newer one the user set.
 */
export class BackupPassphraseKeeper {
  readonly #host: PassphraseHost;
  readonly #secrets: SecretStore;
  #queue: Promise<unknown> = Promise.resolve();

  constructor({
    host,
    secrets,
  }: {
    host: PassphraseHost;
    secrets: SecretStore;
  }) {
    this.#host = host;
    this.#secrets = secrets;
  }

  /** Hands the stored passphrase to the host each time it connects. */
  follow(): () => void {
    return this.#host.onState((state) => {
      if (state.status === 'connected') void this.#unlock();
    });
  }

  /**
   * Encrypts new backups with `input`, or stops with null. The host takes it
   * first, so a passphrase it refuses is never kept.
   */
  set(input: unknown): Promise<BackupStatus> {
    const parsed = BackupPassphrase.nullable().safeParse(input);
    if (!parsed.success)
      return Promise.reject(
        new Error(parsed.error.issues[0]?.message ?? 'Not a passphrase.'),
      );
    const passphrase = parsed.data;
    if (passphrase !== null && !this.#secrets.available())
      return Promise.reject(new Error(NO_KEYCHAIN));
    return this.#serial(async () => {
      const status = await this.#host.call('backups.setPassphrase', {
        passphrase,
      });
      this.#secrets.set(passphrase);
      return status;
    });
  }

  /**
   * Keeps the passphrase that opened a restored backup, when this computer
   * has none yet (a new computer): the restored workspace encrypts its
   * backups, and the host needs it after the restart. One this computer
   * already has stays: the user chose it, and an older backup's may be
   * older. Never throws; without it the Backups setting asks again.
   */
  keepAfterRestore(passphrase: string | undefined): void {
    if (passphrase === undefined || this.#secrets.get() !== undefined) return;
    if (!BackupPassphrase.safeParse(passphrase).success) return;
    try {
      if (this.#secrets.available()) this.#secrets.set(passphrase);
    } catch (error) {
      console.warn('[backups] could not keep the passphrase', describe(error));
    }
  }

  #unlock(): Promise<unknown> {
    return this.#serial(async () => {
      const passphrase = this.#secrets.get();
      if (passphrase === undefined) return;
      await this.#host.call('backups.setPassphrase', { passphrase });
    }).catch((error: unknown) => {
      // An older host, or one that went away again: the next connect retries.
      console.warn(
        '[backups] could not hand over the passphrase',
        describe(error),
      );
    });
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(work, work);
    this.#queue = result.catch(() => undefined);
    return result;
  }
}

/** An error's message only: never what else it carries. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}
