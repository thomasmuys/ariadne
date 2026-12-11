import { NO_USAGE, type UsageTotals } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { tokenCount, usageDetails, usageTotal } from './usage-text.ts';

const totals = (extra: Partial<UsageTotals> = {}): UsageTotals => ({
  tokens: {
    input: 12_340,
    cacheRead: 1_250_000,
    cacheWrite: 40_000,
    output: 8_100,
    reasoning: 2_000,
  },
  costUsd: null,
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

  it('gives the total, then every type of token', () => {
    expect(usageTotal(totals())).toBe('1.3M tokens');
    expect(usageDetails(totals())).toBe(
      '1.3M tokens: 12.3K input, 1.3M cache read, 40K cache write, 8.1K output (2K thinking)',
    );
  });

  it('says which turns the tool did not count', () => {
    expect(usageDetails(totals({ unreported: 1 }))).toBe(
      '1.3M tokens: 12.3K input, 1.3M cache read, 40K cache write, 8.1K output (2K thinking). 1 turn not counted: the tool did not say',
    );
    expect(usageTotal(totals({ turns: 2, unreported: 2 }))).toBe(
      'Its tool did not say how many tokens it took',
    );
  });
});
