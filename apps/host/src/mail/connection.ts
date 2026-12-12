import type { MailSession } from './imap.ts';

/** How long an unused connection stays open, so opening a few messages is quick. */
const IDLE_CLOSE_MS = 60_000;

/** IMAP commands sharing a connection must never change folders under each other. */
export class MailConnection {
  session: MailSession | undefined;
  #idle: NodeJS.Timeout | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  async close(): Promise<void> {
    this.drop();
    await this.#queue;
    clearTimeout(this.#idle);
  }

  drop(): void {
    clearTimeout(this.#idle);
    const session = this.session;
    this.session = undefined;
    // Logging out is a courtesy to the server; a failure changes nothing.
    if (session) void session.close().catch(() => undefined);
  }

  /** Runs IMAP work one at a time, and closes the connection once idle. */
  serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(() => {
      clearTimeout(this.#idle);
      return work();
    });
    this.#queue = run
      .catch(() => undefined)
      .then(() => {
        clearTimeout(this.#idle);
        this.#idle = setTimeout(() => this.drop(), IDLE_CLOSE_MS);
        this.#idle.unref();
      });
    return run;
  }
}
