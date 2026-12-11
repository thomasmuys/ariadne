import { NO_COST, NO_USAGE, type UsageTotals } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  costText,
  tokenCount,
  usageDetails,
  usageTotal,
  usd,
} from './usage-text.ts';

const totals = (extra: Partial<UsageTotals> = {}): UsageTotals => ({
  tokens: {
    input: 12_340,
    cacheRead: 1_250_000,
    cacheWrite: 40_000,
    output: 8_100,
    reasoning: 2_000,
  },
  costUsd: null,
  cost: {
    ...NO_COST,
    usd: 1.236,
    cacheSavingsUsd: 4.5,
    pricedTokens: 1_310_440,
  },
  turns: 3,
  unreported: 0,
  ...extra,
});

describe('usage in words', () => {
  it('counts tokens short', () => {
    expect(tokenCount(950)).toBe('950');
    expect(tokenCount(12_340)).toBe('12.3K');
    expect(tokenCount(1_310_440)).toBe('1.3M');
  });

  it('says nothing before the first turn ends', () => {
    expect(usageTotal(NO_USAGE)).toBeUndefined();
    expect(usageDetails(NO_USAGE)).toBeUndefined();
  });

  it('gives the total and its cost, then every type of token', () => {
    expect(usageTotal(totals())).toBe('1.3M tokens · $1.24');
    expect(usageDetails(totals())).toBe(
      '1.3M tokens · $1.24 at API prices: 12.3K input, 1.3M cache read, 40K cache write, 8.1K output (2K thinking). The cache saved $4.50',
    );
  });

  it('says which turns the tool did not count', () => {
    expect(usageDetails(totals({ unreported: 1 }))).toBe(
      '1.3M tokens · $1.24 at API prices: 12.3K input, 1.3M cache read, 40K cache write, 8.1K output (2K thinking). The cache saved $4.50. 1 turn not counted: the tool did not say',
    );
    expect(usageTotal(totals({ turns: 2, unreported: 2 }))).toBe(
      'Its tool did not say how many tokens it took',
    );
  });

  it('says Unpriced and Local, never $0 for tokens without a price', () => {
    expect(costText(NO_COST)).toBeUndefined();
    expect(costText({ ...NO_COST, unpricedTokens: 10 })).toBe('Unpriced');
    expect(costText({ ...NO_COST, localTokens: 10 })).toBe('Local');
    const unpriced = { ...NO_COST, unpricedTokens: 1_310_440 };
    expect(usageTotal(totals({ cost: unpriced }))).toBe(
      '1.3M tokens · Unpriced',
    );
    expect(usageDetails(totals({ cost: unpriced }))).toMatch(
      /^1\.3M tokens · Unpriced: .+\. No price for its model$/,
    );
    const local = { ...NO_COST, localTokens: 1_310_440 };
    expect(usageTotal(totals({ cost: local }))).toBe('1.3M tokens · Local');
    // Partly priced: the dollars, and how many tokens had no price.
    const part = {
      ...NO_COST,
      usd: 2,
      pricedTokens: 10,
      unpricedTokens: 12_000,
    };
    expect(usageTotal(totals({ cost: part }))).toBe('1.3M tokens · $2.00');
    expect(usageDetails(totals({ cost: part }))).toMatch(
      /^1\.3M tokens · \$2\.00 at API prices: .+\. 12K tokens unpriced: no price for their model$/,
    );
  });

  it('writes dollars to the cent', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(0.001)).toBe('<$0.01');
    expect(usd(0.42)).toBe('$0.42');
    expect(usd(1234.5)).toBe('$1,234.50');
  });
});
