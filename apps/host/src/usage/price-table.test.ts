import type { PriceTableStatus } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import type { WebAnswer, WebFetcher } from '../web-fetch.ts';
import { PriceTable } from './price-table.ts';
import { PriceUpdater } from './price-updater.ts';
import type { PriceSnapshot } from './prices/snapshot.ts';

let dir: string;
let database: OpenedDatabase;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-prices-'));
  database = openDatabase(join(dir, 'workspace.db'));
});

afterEach(() => {
  database.close();
  rmSync(dir, { recursive: true, force: true });
  vi.useRealTimers();
});

const bundled: PriceSnapshot = {
  source: 'test',
  fetchedAt: '2026-12-01T00:00:00.000Z',
  models: { 'claude-opus-5-5': { input: 4e-6, output: 2e-5 } },
};

const litellm = (input: number) =>
  JSON.stringify({
    'claude-opus-5-5': {
      mode: 'chat',
      input_cost_per_token: input,
      output_cost_per_token: 2e-5,
    },
    'gpt-6-sol': {
      mode: 'chat',
      input_cost_per_token: 2e-6,
      output_cost_per_token: 1e-5,
    },
  });

/** A web that answers with `answers`, in turn, and counts what it was asked. */
function web(...answers: (WebAnswer | Error)[]) {
  const asked: string[] = [];
  const fetcher: Pick<WebFetcher, 'get'> = {
    get: (url) => {
      asked.push(url);
      const answer = answers.shift() ?? new Error('no more answers');
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
  };
  return { fetcher, asked };
}
const body = (text: string): WebAnswer => ({
  ok: true,
  url: 'https://raw.githubusercontent.com/x',
  body: new TextEncoder().encode(text),
});

function clock(start: string) {
  let at = Date.parse(start);
  return {
    now: () => new Date(at),
    pass: (ms: number) => (at += ms),
  };
}
const HOUR = 60 * 60_000;

describe('PriceTable', () => {
  it('uses the bundled table until one is downloaded, and keeps that over a restart', async () => {
    const table = new PriceTable(database.db, bundled);
    expect(table.status()).toEqual({
      source: 'bundled',
      updatedAt: bundled.fetchedAt,
      models: 1,
      checkedAt: null,
      error: null,
      refreshing: false,
    } satisfies PriceTableStatus);
    const time = clock('2026-12-11T10:00:00.000Z');
    const { fetcher } = web(body(litellm(1e-6)));
    const heard: PriceTableStatus[] = [];
    table.onChange((status) => heard.push(status));
    const status = await new PriceUpdater({
      table,
      web: fetcher,
      ...time,
    }).refresh();
    expect(status).toMatchObject({
      source: 'downloaded',
      updatedAt: '2026-12-11T10:00:00.000Z',
      models: 2,
      checkedAt: '2026-12-11T10:00:00.000Z',
      error: null,
      refreshing: false,
    });
    expect(heard.map((each) => each.refreshing)).toEqual([true, false]);
    expect(table.list().get('claude-opus-5-5')?.input).toBe(1e-6);
    const again = new PriceTable(database.db, bundled);
    expect(again.status().source).toBe('downloaded');
    expect(again.list().get('gpt-6-sol')?.output).toBe(1e-5);
  });

  it('prefers a bundled table newer than the one downloaded, as after an update', () => {
    new PriceTable(database.db, bundled).keep(
      { 'claude-opus-5-5': { input: 1e-6, output: 1e-6 } },
      '2026-12-05T00:00:00.000Z',
    );
    const newer = { ...bundled, fetchedAt: '2026-12-10T00:00:00.000Z' };
    const table = new PriceTable(database.db, newer);
    expect(table.status().source).toBe('bundled');
    expect(table.list().get('claude-opus-5-5')?.input).toBe(4e-6);
  });

  it('falls back to the bundled table when the stored one does not read', () => {
    database.db.$client
      .prepare(
        "insert into usage_prices (source, fetched_at, models) values ('litellm', '2026-12-20T00:00:00.000Z', '{not json')",
      )
      .run();
    expect(new PriceTable(database.db, bundled).status().source).toBe(
      'bundled',
    );
  });
});

describe('PriceUpdater', () => {
  it('keeps the last table when a download fails, and says why', async () => {
    const table = new PriceTable(database.db, bundled);
    const time = clock('2026-12-11T10:00:00.000Z');
    const { fetcher } = web(
      body(litellm(1e-6)),
      { ok: false, refused: 'status', status: 503 },
      body('{"broken'),
      Object.assign(new Error('connect ECONNREFUSED'), {
        code: 'ECONNREFUSED',
      }),
      Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    );
    const updater = new PriceUpdater({ table, web: fetcher, ...time });
    await updater.refresh();
    const errors: (string | null)[] = [];
    for (let at = 0; at < 4; at++) {
      time.pass(HOUR);
      errors.push((await updater.refresh()).error);
    }
    expect(errors).toEqual([
      'The price list’s site answered with an error (503).',
      'The price list could not be read: it is not valid JSON.',
      'Could not reach the price list’s site.',
      'The price list’s site did not answer in time.',
    ]);
    expect(table.status()).toMatchObject({
      source: 'downloaded',
      updatedAt: '2026-12-11T10:00:00.000Z',
      checkedAt: '2026-12-11T14:00:00.000Z',
    });
    expect(table.list().get('claude-opus-5-5')?.input).toBe(1e-6);
    // The failure is kept for Settings over a restart too.
    expect(new PriceTable(database.db, bundled).status().error).toBe(
      'The price list’s site did not answer in time.',
    );
  });

  it('downloads a day after the last download, an hour after a failure', async () => {
    const table = new PriceTable(database.db, bundled);
    const time = clock('2026-12-11T10:00:00.000Z');
    const { fetcher } = web(
      body(litellm(1e-6)),
      { ok: false, refused: 'size' },
      body(litellm(3e-6)),
    );
    const updater = new PriceUpdater({ table, web: fetcher, ...time });
    expect(updater.due()).toBe(true);
    await updater.refresh();
    time.pass(22 * HOUR);
    expect(updater.due()).toBe(false);
    time.pass(HOUR);
    expect(updater.due()).toBe(true);
    await updater.refresh();
    time.pass(30 * 60_000);
    expect(updater.due()).toBe(false);
    time.pass(30 * 60_000);
    expect(updater.due()).toBe(true);
    await updater.refresh();
    expect(table.list().get('claude-opus-5-5')?.input).toBe(3e-6);
  });

  it('checks on a timer and downloads only when due; one download at a time', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-11T10:00:00.000Z') });
    const table = new PriceTable(database.db, bundled);
    const { fetcher, asked } = web(body(litellm(1e-6)), body(litellm(2e-6)));
    const updater = new PriceUpdater({ table, web: fetcher });
    const stop = updater.every({ firstMs: 1000, everyMs: HOUR });
    const both = [updater.refresh(), updater.refresh()];
    await Promise.all(both);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000 + 5 * HOUR);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20 * HOUR);
    expect(asked).toHaveLength(2);
    stop();
    await updater.close();
  });

  it('is never left refreshing when keeping a table fails', async () => {
    const table = new PriceTable(database.db, bundled);
    const { fetcher } = web(body(litellm(1e-6)));
    vi.spyOn(table, 'keep').mockImplementation(() => {
      throw new Error('database is locked');
    });
    const updater = new PriceUpdater({ table, web: fetcher });
    await expect(updater.refresh()).rejects.toThrow('database is locked');
    expect(table.status().refreshing).toBe(false);
  });

  it('writes nothing once closed', async () => {
    const table = new PriceTable(database.db, bundled);
    let answer: (value: WebAnswer) => void = () => {};
    const updater = new PriceUpdater({
      table,
      web: { get: () => new Promise((resolve) => (answer = resolve)) },
    });
    const running = updater.refresh();
    const closed = updater.close();
    answer(body(litellm(1e-6)));
    await Promise.all([running, closed]);
    expect(table.status().source).toBe('bundled');
  });
});
