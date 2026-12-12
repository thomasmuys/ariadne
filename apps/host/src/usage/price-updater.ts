import type { PriceTableStatus } from '@ariadne/contracts';
import type { WebAnswer, WebFetcher } from '../web-fetch.ts';
import type { PriceTable } from './price-table.ts';
import {
  LITELLM_PRICES_URL,
  MAX_TABLE_BYTES,
  readLiteLlmPrices,
  UnreadableTable,
} from './prices/litellm.ts';

/**
 * How long a download stays fresh: a little under a day, so an hourly
 * check gets a new table within a day of the last.
 */
const FRESH_MS = 23 * 60 * 60_000;
/** After a failed try, how long until the next. */
const RETRY_MS = 60 * 60_000;
const TIMEOUT_MS = 60_000;

/**
 * Gets the newest price table from LiteLLM, at most once a day (and when
 * asked), and hands it to the `PriceTable`. A download that fails keeps
 * the table in use and notes why, so Settings can say so.
 */
export class PriceUpdater {
  readonly #table: PriceTable;
  readonly #web: Pick<WebFetcher, 'get'>;
  readonly #now: () => Date;
  #running: Promise<PriceTableStatus> | undefined;
  #closed = false;

  constructor({
    table,
    web,
    now = () => new Date(),
  }: {
    table: PriceTable;
    web: Pick<WebFetcher, 'get'>;
    now?: () => Date;
  }) {
    this.#table = table;
    this.#web = web;
    this.#now = now;
  }

  /** Downloads the table now, or joins a download under way. */
  refresh(): Promise<PriceTableStatus> {
    this.#running ??= this.#download().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  /**
   * Whether a download is due: 23 hours after the last one that worked, and
   * an hour after one that failed.
   */
  due(): boolean {
    const now = this.#now().getTime();
    const downloaded = this.#table.downloadedAt();
    if (downloaded !== null && now - Date.parse(downloaded) < FRESH_MS)
      return false;
    const { checkedAt } = this.#table.status();
    return checkedAt === null || now - Date.parse(checkedAt) >= RETRY_MS;
  }

  /**
   * Looks `firstMs` after start whether a download is due, then every
   * `everyMs`. Returns a stop function.
   */
  every({
    firstMs,
    everyMs,
  }: {
    firstMs: number;
    everyMs: number;
  }): () => void {
    const tick = () => {
      if (this.due())
        this.refresh().catch((error: unknown) =>
          console.error('[usage] could not keep the price table', error),
        );
      timer = setTimeout(tick, everyMs);
      timer.unref();
    };
    let timer = setTimeout(tick, firstMs);
    timer.unref();
    return () => clearTimeout(timer);
  }

  /** Waits for a download under way, so none writes after the database closes. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#running?.catch(() => undefined);
  }

  #isClosed(): boolean {
    return this.#closed;
  }

  async #download(): Promise<PriceTableStatus> {
    if (this.#closed) return this.#table.status();
    this.#table.setRefreshing(true);
    let result: { models: ReturnType<typeof readLiteLlmPrices> } | string;
    try {
      const answer = await this.#web.get(LITELLM_PRICES_URL, {
        accept: 'application/json, text/plain;q=0.9',
        // GitHub serves raw files as text/plain.
        wanted: /^(application\/json|text\/plain)\b/,
        maxBytes: MAX_TABLE_BYTES,
        timeoutMs: TIMEOUT_MS,
      });
      result = answer.ok
        ? { models: readLiteLlmPrices(new TextDecoder().decode(answer.body)) }
        : refusalText(answer);
    } catch (error) {
      result = failureText(error);
    }
    try {
      // Closed while it downloaded: the database may be gone.
      if (this.#isClosed()) return this.#table.status();
      const at = this.#now().toISOString();
      if (typeof result === 'string') {
        console.warn('[usage] could not update the price table', result);
        this.#table.failed(result, at);
      } else this.#table.keep(result.models, at);
      return this.#table.status();
    } finally {
      // Also when keeping it failed (the database busy or full).
      this.#table.setRefreshing(false);
    }
  }
}

function refusalText(answer: Exclude<WebAnswer, { ok: true }>): string {
  switch (answer.refused) {
    case 'status':
      return `The price list’s site answered with an error (${answer.status}).`;
    case 'size':
      return 'The price list was larger than expected.';
    case 'type':
    case 'redirects':
      return 'The price list’s address did not return a price list.';
  }
}

function failureText(error: unknown): string {
  if (error instanceof UnreadableTable)
    return `The price list could not be read: ${error.message}.`;
  if (error instanceof Error && /^(Timeout|Abort)Error$/.test(error.name))
    return 'The price list’s site did not answer in time.';
  return 'Could not reach the price list’s site.';
}
