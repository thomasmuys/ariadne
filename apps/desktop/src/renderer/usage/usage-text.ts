import { totalTokens, type UsageTotals } from '@ariadne/contracts';

/*
 * Usage in words: how many tokens a run or a conversation took, for its
 * header. Pure, so the words are tested apart from the view.
 */

const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** A count of tokens, short: 950, 12.3K, 1.2M. */
export function tokenCount(count: number): string {
  return compact.format(count);
}

/** `1.3M tokens`, or undefined when nothing was counted yet. */
export function usageTotal(totals: UsageTotals): string | undefined {
  if (totals.turns === 0) return undefined;
  if (totals.turns === totals.unreported)
    return 'Its tool did not say how many tokens it took';
  const total = totalTokens(totals.tokens);
  return `${tokenCount(total)} ${total === 1 ? 'token' : 'tokens'}`;
}

/** Tokens by type, the part spent thinking, and turns the tool left out. */
export function usageDetails(totals: UsageTotals): string | undefined {
  const total = usageTotal(totals);
  if (total === undefined || totals.turns === totals.unreported) return total;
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
  return `${total}: ${parts.join(', ')}${missing}`;
}
