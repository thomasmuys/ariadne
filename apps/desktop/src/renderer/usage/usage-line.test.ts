// @vitest-environment happy-dom
import type {
  HostEvent,
  PriceTableStatus,
  UsageTotals,
} from '@ariadne/contracts';
import { NO_COST, NO_TOKENS } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { createUsageLine } from './usage-line.ts';

const spent = (input: number, usd?: number): UsageTotals => ({
  tokens: { ...NO_TOKENS, input },
  costUsd: null,
  cost:
    usd === undefined
      ? { ...NO_COST, unpricedTokens: input }
      : { ...NO_COST, usd, pricedTokens: input },
  turns: 1,
  unreported: 0,
});

/** A host whose answers to `usage.totals` wait until the test settles them. */
function fakeHost() {
  const asked: { params: unknown; settle: (totals: UsageTotals) => void }[] =
    [];
  let listener: (event: HostEvent) => void = () => {};
  const api = {
    call: (_method: string, params: unknown) =>
      new Promise((resolve) => asked.push({ params, settle: resolve })),
    onHostEvent: (on: (event: HostEvent) => void) => {
      listener = on;
      return () => (listener = () => {});
    },
  } as unknown as Parameters<typeof createUsageLine>[0]['api'];
  const push = (id: string, totals: UsageTotals, kind = 'run' as const) =>
    listener({
      type: 'event',
      event: 'usage.changed',
      data: { subject: { kind, id }, totals },
    });
  const prices = (
    refreshing: boolean,
    updatedAt = '2026-12-11T10:00:00.000Z',
  ) =>
    listener({
      type: 'event',
      event: 'usage.pricesChanged',
      data: {
        source: 'downloaded',
        updatedAt,
        models: 600,
        checkedAt: '2026-12-11T10:00:00.000Z',
        error: null,
        refreshing,
      } satisfies PriceTableStatus,
    });
  return { api, asked, push, prices };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the usage line', () => {
  it("shows the shown run's tokens and follows them as turns end", async () => {
    const host = fakeHost();
    const line = createUsageLine({
      api: host.api,
      kind: 'run',
      className: 'run-usage',
      detailed: false,
    });
    expect(line.element.hidden).toBe(true);
    line.show('r1');
    expect(host.asked[0]?.params).toEqual({ kind: 'run', id: 'r1' });
    host.asked[0]!.settle(spent(1200));
    await settled();
    expect(shownText(line.element)).toBe('1.2K tokens · Unpriced');
    const details =
      '1.2K tokens · Unpriced: 1.2K input, 0 cache read, 0 cache write, 0 output. No price for its model';
    expect(line.element.title).toBe(details);
    // A screen reader reads the types, which the tooltip only shows on hover.
    expect(line.element.querySelector('.visually-hidden')?.textContent).toBe(
      details,
    );
    host.push('r1', spent(5000, 0.02));
    expect(shownText(line.element)).toBe('5K tokens · $0.02');
    // Another run's tokens are not this one's.
    host.push('r2', spent(9000));
    expect(shownText(line.element)).toBe('5K tokens · $0.02');
    line.dispose();
  });

  it('asks again at new prices once they are in', async () => {
    const host = fakeHost();
    const line = createUsageLine({
      api: host.api,
      kind: 'run',
      className: 'run-usage',
      detailed: false,
    });
    line.show('r1');
    host.asked[0]!.settle(spent(5000));
    await settled();
    host.prices(true, '2026-12-10T10:00:00.000Z');
    expect(host.asked).toHaveLength(1);
    // A failed update keeps the table: nothing to ask.
    host.prices(false, '2026-12-10T10:00:00.000Z');
    expect(host.asked).toHaveLength(1);
    host.prices(false);
    expect(host.asked[1]?.params).toEqual({ kind: 'run', id: 'r1' });
    host.asked[1]!.settle(spent(5000, 0.02));
    await settled();
    expect(shownText(line.element)).toBe('5K tokens · $0.02');
    line.dispose();
  });

  it('keeps a pushed total over an older answer that lands after it', async () => {
    const host = fakeHost();
    const line = createUsageLine({
      api: host.api,
      kind: 'run',
      className: 'run-usage',
      detailed: true,
    });
    line.show('r1');
    host.push('r1', spent(5000));
    host.asked[0]!.settle(spent(1200));
    await settled();
    expect(line.element.textContent).toMatch(/^5K tokens · Unpriced:/);
    line.dispose();
  });

  it('drops the answer for a run no longer shown', async () => {
    const host = fakeHost();
    const line = createUsageLine({
      api: host.api,
      kind: 'conversation',
      className: 'chat-usage',
      detailed: false,
    });
    line.show('c1');
    line.show('c2');
    host.asked[0]!.settle(spent(1200));
    await settled();
    expect(line.element.hidden).toBe(true);
    host.asked[1]!.settle(spent(300));
    await settled();
    expect(shownText(line.element)).toBe('300 tokens · Unpriced');
    line.dispose();
  });
});

/** The text a sighted user sees on the line. */
function shownText(line: HTMLElement): string | null {
  return line.querySelector('[aria-hidden="true"]')?.textContent ?? null;
}
