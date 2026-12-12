import {
  ModelPrice,
  type PriceList,
  type PriceTableStatus,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { usagePrices } from '../db/usage-schema.ts';
import type { PriceEntries } from './prices/litellm.ts';
import bundled from './prices/snapshot.json' with { type: 'json' };
import type { PriceSnapshot } from './prices/snapshot.ts';

/** The only source so far: LiteLLM's table. */
const SOURCE = 'litellm';
const MAX_ERROR = 300;

/** The table that came with the app. */
const BUNDLED_PRICES: PriceSnapshot = {
  source: bundled.source,
  // A date that doesn't read would make every status invalid.
  fetchedAt: Number.isNaN(Date.parse(bundled.fetchedAt))
    ? new Date(0).toISOString()
    : new Date(bundled.fetchedAt).toISOString(),
  models: bundled.models,
};

/** Model prices from a stored or bundled table, skipping any that don't read. */
function priceList(models: unknown): Map<string, ModelPrice> {
  const list = new Map<string, ModelPrice>();
  if (typeof models !== 'object' || models === null) return list;
  for (const [name, value] of Object.entries(models)) {
    const price = ModelPrice.safeParse(value);
    if (price.success) list.set(name, price.data);
  }
  return list;
}

type Listener = (status: PriceTableStatus) => void;

interface Table {
  source: PriceTableStatus['source'];
  updatedAt: string;
  list: PriceList;
}

/**
 * The prices usage is costed at: the newest table the host downloaded, or
 * the one that came with the app when that is newer or none was. Keeps
 * the downloaded table and how the last try to get one went in the
 * database, so a restart or a failed download keeps the last good table.
 * Getting tables is `PriceUpdater`'s job.
 */
export class PriceTable {
  readonly #db: WorkspaceDb;
  readonly #bundled: PriceSnapshot;
  readonly #listeners = new Set<Listener>();
  #table: Table;
  #checkedAt: string | null = null;
  #error: string | null = null;
  #refreshing = false;

  constructor(db: WorkspaceDb, bundledTable: PriceSnapshot = BUNDLED_PRICES) {
    this.#db = db;
    this.#bundled = bundledTable;
    this.#table = this.#fromBundle();
    const row = db
      .select()
      .from(usagePrices)
      .where(eq(usagePrices.source, SOURCE))
      .get();
    if (!row) return;
    this.#checkedAt = row.checkedAt;
    this.#error = row.error;
    if (row.models === null || row.fetchedAt === null) return;
    if (row.fetchedAt <= this.#bundled.fetchedAt) return;
    let models: unknown;
    try {
      models = JSON.parse(row.models);
    } catch {
      return;
    }
    const list = priceList(models);
    if (list.size > 0)
      this.#table = { source: 'downloaded', updatedAt: row.fetchedAt, list };
  }

  /** The prices in use now. */
  list(): PriceList {
    return this.#table.list;
  }

  status(): PriceTableStatus {
    return {
      source: this.#table.source,
      updatedAt: this.#table.updatedAt,
      models: this.#table.list.size,
      checkedAt: this.#checkedAt,
      error: this.#error,
      refreshing: this.#refreshing,
    };
  }

  /** When the downloaded table was fetched; null when none was. */
  downloadedAt(): string | null {
    return this.#table.source === 'downloaded' ? this.#table.updatedAt : null;
  }

  /** Hears every change to the table or its status. */
  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Says a download started or ended. */
  setRefreshing(refreshing: boolean): void {
    if (this.#refreshing === refreshing) return;
    this.#refreshing = refreshing;
    this.#announce();
  }

  /** Keeps a table just downloaded at `at`, and uses it; the download is over. */
  keep(models: PriceEntries, at: string): void {
    const list = priceList(models);
    if (list.size === 0) {
      this.failed('The price list could not be read: it prices no models.', at);
      return;
    }
    this.#save({
      fetchedAt: at,
      models: JSON.stringify(Object.fromEntries(list)),
      checkedAt: at,
      error: null,
    });
    this.#table = { source: 'downloaded', updatedAt: at, list };
    this.#checkedAt = at;
    this.#error = null;
    this.#refreshing = false;
    this.#announce();
  }

  /** Notes a download that failed at `at`, keeping the table in use; the download is over. */
  failed(reason: string, at: string): void {
    const error = reason.slice(0, MAX_ERROR);
    this.#save({ checkedAt: at, error });
    this.#checkedAt = at;
    this.#error = error;
    this.#refreshing = false;
    this.#announce();
  }

  #fromBundle(): Table {
    return {
      source: 'bundled',
      updatedAt: this.#bundled.fetchedAt,
      list: priceList(this.#bundled.models),
    };
  }

  #save(change: Partial<typeof usagePrices.$inferInsert>): void {
    this.#db
      .insert(usagePrices)
      .values({ source: SOURCE, ...change })
      .onConflictDoUpdate({ target: usagePrices.source, set: change })
      .run();
  }

  #announce(): void {
    const status = this.status();
    for (const listener of this.#listeners) {
      try {
        listener(status);
      } catch (error) {
        console.error('[host] a price table listener failed', error);
      }
    }
  }
}
