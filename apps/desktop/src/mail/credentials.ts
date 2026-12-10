import { MailLogin, type MailStatus } from '@ariadne/contracts';
import type { HostClient } from '../host-client.ts';
import type { MicrosoftAuth } from './microsoft/auth.ts';
import { MicrosoftRefused } from './microsoft/oauth.ts';

/** What mail credentials use of the host connection. */
export type MailHost = Pick<HostClient, 'call' | 'onState'>;

/**
 * Where the account's secret is kept (the app password, or a Microsoft
 * account's refresh token): the OS keychain, or a stand-in in tests.
 */
export interface SecretStore {
  get(): string | undefined;
  available(): boolean;
  set(secret: string | null): void;
}

/** How often main looks at whether the access token runs out soon. */
const CHECK_EVERY_MS = 60_000;
/** How long before it runs out main gets a fresh access token. */
const REFRESH_BEFORE_MS = 5 * 60_000;

const NO_KEYCHAIN = 'This computer cannot store the password securely.';

/**
 * The account's secret on its way from the user to the host. Main keeps
 * it encrypted by the OS and hands the host what it needs on every
 * connect, so the workspace database, backups and logs never hold it.
 * For a Microsoft account that is a short-lived access token, which main
 * renews from the stored refresh token before it runs out.
 */
export class MailCredentials {
  readonly #host: MailHost;
  readonly #secrets: SecretStore;
  readonly #microsoft: MicrosoftAuth | undefined;
  readonly #now: () => number;
  /** Bumped by every connect, sign-in and disconnect: older work keeps nothing. */
  #generation = 0;
  /** When the host's access token runs out; undefined for a password. */
  #expiresAt: number | undefined;
  /** The refresh under way, for the generation that started it. */
  #refreshing: { generation: number; done: Promise<void> } | undefined;
  #signIn: AbortController | undefined;

  constructor({
    host,
    secrets,
    microsoft,
    now = Date.now,
  }: {
    host: MailHost;
    secrets: SecretStore;
    /** Undefined while this build has no Microsoft client id. */
    microsoft: MicrosoftAuth | undefined;
    now?: () => number;
  }) {
    this.#host = host;
    this.#secrets = secrets;
    this.#microsoft = microsoft;
    this.#now = now;
  }

  /**
   * Hands the stored secret to the host each time it connects, and keeps
   * a Microsoft account's access token fresh. Returns a stop function.
   */
  follow(): () => void {
    const stopFollowing = this.#host.onState((state) => {
      if (state.status === 'connected') void this.#unlock();
    });
    // A timer that only compares clocks still works after the computer sleeps.
    const timer = setInterval(() => {
      const expiresAt = this.#expiresAt;
      if (
        expiresAt !== undefined &&
        this.#now() > expiresAt - REFRESH_BEFORE_MS
      )
        void this.#refresh();
    }, CHECK_EVERY_MS);
    timer.unref();
    return () => {
      stopFollowing();
      clearInterval(timer);
    };
  }

  /** Signs in on the host first, then keeps the password that worked. */
  async connect(input: unknown): Promise<MailStatus> {
    const login = MailLogin.parse(input);
    if (login.account.signIn !== 'password')
      throw new Error('Sign in with Microsoft from its own button.');
    if (!this.#secrets.available()) throw new Error(NO_KEYCHAIN);
    const generation = this.#change();
    const status = await this.#host.call('mail.connect', login);
    this.#keep(generation, login.secret, undefined);
    return status;
  }

  /**
   * Signs in to a Microsoft account in the browser, connects its mail on
   * the host, then keeps the refresh token. A second press, or `cancel`,
   * stops a sign-in still waiting for the browser.
   */
  async signInWithMicrosoft(): Promise<MailStatus> {
    const microsoft = this.#microsoft;
    if (!microsoft)
      throw new Error(
        'Sign in with Microsoft is not set up in this build yet.',
      );
    if (!this.#secrets.available()) throw new Error(NO_KEYCHAIN);
    const generation = this.#change();
    const signIn = new AbortController();
    this.#signIn = signIn;
    const tokens = await microsoft.signIn(signIn.signal).finally(() => {
      if (this.#signIn === signIn) this.#signIn = undefined;
    });
    if (generation !== this.#generation)
      throw new Error('The account changed while signing in.');
    const status = await this.#host.call('mail.connect', {
      account: {
        host: microsoft.servers.imap.host,
        port: microsoft.servers.imap.port,
        user: tokens.user,
        smtp: microsoft.servers.smtp,
        signIn: 'microsoft',
      },
      secret: tokens.accessToken,
    });
    this.#keep(generation, tokens.refreshToken, tokens.expiresAt);
    return status;
  }

  /** Stops a Microsoft sign-in that waits for the browser. */
  cancelSignIn(): void {
    this.#signIn?.abort();
    this.#signIn = undefined;
  }

  async disconnect(): Promise<MailStatus> {
    this.#change();
    this.#secrets.set(null);
    return this.#host.call('mail.disconnect');
  }

  /** Starts a new account change: older work, a sign-in included, ends. */
  #change(): number {
    this.cancelSignIn();
    this.#expiresAt = undefined;
    this.#generation += 1;
    return this.#generation;
  }

  /** Keeps the secret that worked, unless the account changed meanwhile. */
  #keep(
    generation: number,
    secret: string,
    expiresAt: number | undefined,
  ): void {
    if (generation !== this.#generation)
      throw new Error('The account changed while signing in.');
    this.#secrets.set(secret);
    this.#expiresAt = expiresAt;
  }

  /** Hands the host the stored password, or a fresh Microsoft token. */
  async #unlock(): Promise<void> {
    const generation = this.#generation;
    try {
      const secret = this.#secrets.get();
      if (secret === undefined) return;
      const { account } = await this.#host.call('mail.status');
      if (!account || generation !== this.#generation) return;
      if (account.signIn === 'microsoft') {
        if (!this.#microsoft) return;
        // Counts as run out, so the timer retries a refresh that fails.
        this.#expiresAt = 0;
        await this.#refresh();
      } else await this.#host.call('mail.unlock', { secret });
    } catch (error) {
      // The host has no account (a restored backup, say): the mail view
      // asks to connect again, and the secret goes with the next one.
      console.warn('[mail] could not unlock the account', describe(error));
    }
  }

  /** Gets a fresh access token, keeps the new refresh token, tells the host. */
  #refresh(): Promise<void> {
    const generation = this.#generation;
    // One from an older account would drop its answer: start a new one.
    if (this.#refreshing?.generation === generation)
      return this.#refreshing.done;
    const refreshing = {
      generation,
      done: this.#refreshNow().finally(() => {
        if (this.#refreshing === refreshing) this.#refreshing = undefined;
      }),
    };
    this.#refreshing = refreshing;
    return refreshing.done;
  }

  async #refreshNow(): Promise<void> {
    const generation = this.#generation;
    const refreshToken = this.#secrets.get();
    if (!this.#microsoft || refreshToken === undefined) return;
    try {
      const tokens = await this.#microsoft.refresh(refreshToken);
      if (generation !== this.#generation) return;
      this.#keep(generation, tokens.refreshToken, tokens.expiresAt);
      await this.#host.call('mail.unlock', { secret: tokens.accessToken });
    } catch (error) {
      // Microsoft wants a new sign-in: stop asking. The host says so once
      // its token runs out. Other problems (offline) retry next minute.
      if (error instanceof MicrosoftRefused && generation === this.#generation)
        this.#expiresAt = undefined;
      console.warn(
        '[mail] could not renew the Microsoft sign-in',
        describe(error),
      );
    }
  }
}

/** An error's message only: never what else it carries. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}
