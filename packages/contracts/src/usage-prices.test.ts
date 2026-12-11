import { describe, expect, it } from 'vitest';
import { NO_TOKENS, type UsageTokens } from './usage.ts';
import {
  findPrice,
  priceNames,
  priceTotals,
  priceUsage,
  type ModelPrice,
  type PriceList,
} from './usage-prices.ts';

const M = 1e-6;
const opus: ModelPrice = {
  input: 4 * M,
  output: 20 * M,
  cacheRead: 0.2 * M,
  cacheWrite: 5 * M,
};
const haiku: ModelPrice = {
  input: 0.1 * M,
  output: 0.5 * M,
  cacheRead: 0.01 * M,
  cacheWrite: 0.125 * M,
  tiers: [
    {
      above: 100_000,
      input: 0.5 * M,
      output: 2.5 * M,
      cacheRead: 0.05 * M,
      cacheWrite: 0.625 * M,
    },
  ],
};
const list: PriceList = new Map([
  ['claude-opus-5-5', opus],
  ['claude-haiku-5-5', haiku],
  ['claude-sonnet-4-5', opus],
  ['gpt-6.1-sol', { input: 2 * M, output: 10 * M }],
]);

const tokens = (extra: Partial<UsageTokens>): UsageTokens => ({
  ...NO_TOKENS,
  ...extra,
});
const claude = (model: string | null, spent: Partial<UsageTokens>) => ({
  tool: 'claude' as const,
  model,
  tokens: tokens(spent),
});
const usdOf = (price: ReturnType<typeof priceUsage>) =>
  price.kind === 'priced' ? price.usd : undefined;

describe('priceUsage', () => {
  it('prices each type of token at its own rate', () => {
    const million = 1_000_000;
    expect(
      usdOf(priceUsage(list, claude('claude-opus-5-5', { input: million }))),
    ).toBeCloseTo(4);
    expect(
      usdOf(priceUsage(list, claude('claude-opus-5-5', { output: million }))),
    ).toBeCloseTo(20);
    expect(
      usdOf(
        priceUsage(list, claude('claude-opus-5-5', { cacheRead: million })),
      ),
    ).toBeCloseTo(0.2);
    expect(
      usdOf(
        priceUsage(list, claude('claude-opus-5-5', { cacheWrite: million })),
      ),
    ).toBeCloseTo(5);
  });

  it('does not pay for reasoning twice: it is part of output', () => {
    const price = priceUsage(
      list,
      claude('claude-opus-5-5', { output: 1_000_000, reasoning: 600_000 }),
    );
    expect(usdOf(price)).toBeCloseTo(20);
  });

  it('counts what the cache saved against sending it as input', () => {
    const price = priceUsage(
      list,
      claude('claude-opus-5-5', { cacheRead: 1_000_000 }),
    );
    expect(price).toEqual({
      kind: 'priced',
      usd: expect.closeTo(0.2) as number,
      cacheSavingsUsd: expect.closeTo(3.8) as number,
    });
  });

  it('prices cache at input when the table gives no cache price', () => {
    const price = priceUsage(list, {
      tool: 'codex',
      model: 'gpt-6.1-sol',
      tokens: tokens({ cacheRead: 1_000_000, cacheWrite: 1_000_000 }),
    });
    expect(price).toEqual({ kind: 'priced', usd: 4, cacheSavingsUsd: 0 });
  });

  it('applies a long-context tier only to one request over its size', () => {
    // 60k input and 50k read from the cache: a prompt of 110k.
    const big = claude('claude-haiku-5-5', {
      input: 60_000,
      cacheRead: 50_000,
      output: 1_000,
    });
    expect(usdOf(priceUsage(list, big, { perRequest: true }))).toBeCloseTo(
      60_000 * 0.5 * M + 50_000 * 0.05 * M + 1_000 * 2.5 * M,
    );
    // Summed over a turn's requests, nothing says any one was that big.
    expect(usdOf(priceUsage(list, big))).toBeCloseTo(
      60_000 * 0.1 * M + 50_000 * 0.01 * M + 1_000 * 0.5 * M,
    );
    // At the threshold itself, the base prices still apply.
    const edge = claude('claude-haiku-5-5', { input: 100_000 });
    expect(usdOf(priceUsage(list, edge, { perRequest: true }))).toBeCloseTo(
      100_000 * 0.1 * M,
    );
  });

  it('takes the highest tier a request is over', () => {
    const tiered: PriceList = new Map([
      [
        'm',
        {
          input: 1 * M,
          output: 1 * M,
          tiers: [
            { above: 200_000, input: 3 * M, output: 3 * M },
            { above: 100_000, input: 2 * M, output: 2 * M },
          ],
        },
      ],
    ]);
    const at = (input: number) =>
      usdOf(priceUsage(tiered, claude('m', { input }), { perRequest: true }));
    expect(at(150_000)).toBeCloseTo(0.3);
    expect(at(250_000)).toBeCloseTo(0.75);
  });

  it('says Unpriced for a model the table does not know, or none', () => {
    expect(priceUsage(list, claude('claude-made-up-9', { input: 5 }))).toEqual({
      kind: 'unpriced',
    });
    expect(priceUsage(list, claude(null, { input: 5 }))).toEqual({
      kind: 'unpriced',
    });
    expect(
      priceUsage(new Map(), claude('claude-opus-5-5', { input: 5 })),
    ).toEqual({
      kind: 'unpriced',
    });
  });

  it('says Local for a model on this computer, whatever its name', () => {
    expect(
      priceUsage(list, {
        tool: 'local',
        model: 'claude-opus-5-5',
        tokens: tokens({ input: 5 }),
      }),
    ).toEqual({ kind: 'local' });
  });
});

describe('model names', () => {
  it('finds a model under the names tools give it', () => {
    for (const name of [
      'claude-opus-5-5',
      'Claude-Opus-5-5',
      'claude-opus-5-5[1m]',
      'anthropic/claude-opus-5-5',
      'claude-opus-5-5-20261120',
      'claude-sonnet-4.5',
    ])
      expect(findPrice(list, name), name).toBeDefined();
    expect(findPrice(list, 'gpt-6.1-sol')).toBeDefined();
    expect(findPrice(list, 'claude-opus')).toBeUndefined();
  });

  it('reads only the start of a very long name', () => {
    const names = priceNames(`${'x'.repeat(50_000)}/y`);
    expect(names.every((name) => name.length <= 100)).toBe(true);
  });
});

describe('priceTotals', () => {
  it('adds up priced, unpriced and local tokens apart', () => {
    const cost = priceTotals(list, [
      { ...claude('claude-opus-5-5', { input: 1_000_000 }), costUsd: null },
      // Unknown to the table, but Claude Code said what it cost.
      { ...claude('claude-new-6', { output: 10 }), costUsd: 1.5 },
      { ...claude('mystery', { input: 7, output: 3 }), costUsd: null },
      {
        tool: 'local',
        model: 'llama',
        tokens: tokens({ input: 40 }),
        costUsd: null,
      },
    ]);
    expect(cost.usd).toBeCloseTo(5.5);
    expect(cost.pricedTokens).toBe(1_000_010);
    expect(cost.unpricedTokens).toBe(10);
    expect(cost.localTokens).toBe(40);
    expect(cost.cacheSavingsUsd).toBe(0);
  });
});
