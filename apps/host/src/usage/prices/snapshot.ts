import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  LITELLM_PRICES_URL,
  MAX_TABLE_BYTES,
  readLiteLlmPrices,
  type PriceEntries,
} from './litellm.ts';

/*
 * The price table that ships with the app, for use until the host has
 * fetched a newer one (and offline). `snapshot.json` is kept in the
 * repository and refreshed with `pnpm --filter @ariadne/host
 * prices:update`; the packaged build bundles a fresh copy when it can
 * reach the source (`apps/desktop/build.mjs`).
 *
 * Imports only Node and its own folder: the build runs it as it is.
 */

/** The bundled table: where and when it was fetched, and its prices. */
export interface PriceSnapshot {
  source: string;
  fetchedAt: string;
  models: PriceEntries;
}

/** Where the repository's snapshot lives. */
export const SNAPSHOT_PATH = fileURLToPath(
  new URL('snapshot.json', import.meta.url),
);

/** The snapshot as `snapshot.json` keeps it. */
export function snapshotText(snapshot: PriceSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/** Fetches the current table from its source, read into a snapshot. */
export async function downloadSnapshot(
  timeoutMs = 60_000,
): Promise<PriceSnapshot> {
  const response = await fetch(LITELLM_PRICES_URL, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`The source answered ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_TABLE_BYTES) throw new Error('The table is too large');
  return {
    source: LITELLM_PRICES_URL,
    fetchedAt: new Date().toISOString(),
    models: readLiteLlmPrices(text),
  };
}

// `node src/usage/prices/snapshot.ts` refreshes the repository's snapshot.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const snapshot = await downloadSnapshot();
  writeFileSync(SNAPSHOT_PATH, snapshotText(snapshot));
  console.log(
    `Wrote ${Object.keys(snapshot.models).length} model prices to ${SNAPSHOT_PATH}`,
  );
}
