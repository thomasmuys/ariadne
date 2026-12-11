import {
  totalTokens,
  type UsageCost,
  type UsageTotals,
} from '@ariadne/contracts';

/*
 * Usage in words: how many tokens a run or a conversation took, and what
 * they would have cost at API prices, for its header. Pure, so the words
 * are tested apart from the view.
 */

const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** A count of tokens, short: 950, 12.3K, 1.2M. */
export function tokenCount(count: number): string {
  return compact.format(count);
}

const dollars = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

/** Dollars, to the cent: $0.42, $1,234.50; under a cent, <$0.01. */
export function usd(amount: number): string {
  if (amount > 0 && amount < 0.005) return '<$0.01';
  return dollars.format(amount);
}

/**
 * What the tokens would have cost: dollars where any had a price,
 * `Unpriced` when none did, `Local` for a model on this computer, and
 * undefined for no tokens. Never $0 for tokens without a price.
 */
export function costText(cost: UsageCost): string | undefined {
  if (cost.pricedTokens > 0) return usd(cost.usd);
  if (cost.unpricedTokens > 0) return 'Unpriced';
  if (cost.localTokens > 0) return 'Local';
  return undefined;
}

/** `1.3M tokens · $4.20`, or undefined when nothing was counted yet. */
export function usageTotal(totals: UsageTotals): string | undefined {
  if (totals.turns === 0) return undefined;
  if (totals.turns === totals.unreported)
    return 'Its tool did not say how many tokens it took';
  const total = totalTokens(totals.tokens);
  const tokens = `${tokenCount(total)} ${total === 1 ? 'token' : 'tokens'}`;
  const cost = costText(totals.cost);
  return cost === undefined ? tokens : `${tokens} · ${cost}`;
}

/** What the cost leaves out: cache savings, and tokens with no price. */
function costDetails(cost: UsageCost): string {
  const parts: string[] = [];
  if (cost.pricedTokens > 0) {
    if (cost.cacheSavingsUsd > 0)
      parts.push(`The cache saved ${usd(cost.cacheSavingsUsd)}`);
    if (cost.unpricedTokens > 0)
      parts.push(
        `${tokenCount(cost.unpricedTokens)} tokens unpriced: no price for their model`,
      );
  } else if (cost.unpricedTokens > 0) parts.push('No price for its model');
  else if (cost.localTokens > 0) parts.push('A model on this computer');
  return parts.map((part) => `. ${part}`).join('');
}

/**
 * Tokens by type, the part spent thinking, what they would have cost, and
 * turns the tool left out.
 */
export function usageDetails(totals: UsageTotals): string | undefined {
  if (totals.turns === 0) return undefined;
  if (totals.turns === totals.unreported) return usageTotal(totals);
  const total = `${usageTotal(totals)}${totals.cost.pricedTokens > 0 ? ' at API prices' : ''}`;
  const { input, cacheRead, cacheWrite, output, reasoning } = totals.tokens;
  const parts = [
    `${tokenCount(input)} input`,
    `${tokenCount(cacheRead)} cache read`,
    `${tokenCount(cacheWrite)} cache write`,
    `${tokenCount(output)} output${reasoning > 0 ? ` (${tokenCount(reasoning)} thinking)` : ''}`,
  ];
  const missing =
    totals.unreported > 0
      ? `. ${totals.unreported} ${totals.unreported === 1 ? 'turn' : 'turns'} not counted: the tool did not say`
      : '';
  return `${total}: ${parts.join(', ')}${costDetails(totals.cost)}${missing}`;
}
