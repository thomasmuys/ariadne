import {
  planRatio,
  type AccountLimits,
  type LimitStatus,
  totalTokens,
  usageToolName,
  type UsageBreakdownBy,
  type UsageBreakdownRow,
  type UsageCost,
  type UsageLimits,
  type UsagePlans,
  type UsageRange,
  type UsageSummary,
  type UsageTokens,
} from '@ariadne/contracts';

/*
 * Usage in words for the assistant and agents: the Usage view's numbers
 * (its total, a row per tool, its breakdown and the plans' comparison) and
 * its Limits tab, exact rather than rounded. Days and hours are in this
 * computer's time, as the chart shows them; other times are in UTC.
 */

const RANGE_WORDS: Record<UsageRange, string> = {
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
  '30d': 'the last 30 days',
  '90d': 'the last 90 days',
};

const BY_WORDS: Record<UsageBreakdownBy, string> = {
  model: 'By model',
  project: 'By project',
  tool: 'By tool',
  account: 'By account',
  day: 'By day (this computer’s time)',
  top: 'Runs and chats that used most',
};

/** Most limits reached one answer lists. */
const MAX_HITS = 20;

const STATUS_WORDS: Record<LimitStatus, string> = {
  allowed: '',
  warning: ', close to its limit',
  reached: ', limit reached',
};

const count = new Intl.NumberFormat('en');
const dollars = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Dollars to the cent; under a cent, <$0.01. */
function usd(amount: number): string {
  return amount > 0 && amount < 0.005 ? '<$0.01' : dollars.format(amount);
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${count.format(n)} ${n === 1 ? one : many}`;

/** A time as `2026-12-12 15:00 UTC`. */
const utc = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

/**
 * What the tokens would have cost, as the view says it: dollars at API
 * prices where any had a price, and what that leaves out.
 */
function costWords(cost: UsageCost): string {
  const parts: string[] = [];
  if (cost.pricedTokens > 0) parts.push(`${usd(cost.usd)} at API prices`);
  if (cost.unpricedTokens > 0)
    parts.push(
      `${plural(cost.unpricedTokens, 'token')} with no price for their model`,
    );
  if (cost.localTokens > 0)
    parts.push(`${plural(cost.localTokens, 'token')} on a local model (free)`);
  if (cost.cacheSavingsUsd > 0)
    parts.push(`the cache saved ${usd(cost.cacheSavingsUsd)}`);
  return parts.length === 0 ? 'no cost' : parts.join(', ');
}

function tokenWords(tokens: UsageTokens): string {
  const { input, cacheRead, cacheWrite, output, reasoning } = tokens;
  const thinking =
    reasoning > 0 ? `, ${count.format(reasoning)} of it thinking` : '';
  return `${plural(totalTokens(tokens), 'token')} (${count.format(input)} input, ${count.format(cacheRead)} cache read, ${count.format(cacheWrite)} cache write, ${count.format(output)} output${thinking})`;
}

/** A local day (or hour, for the last 24 hours) as the chart shows it. */
function bucketName(start: string, range: UsageRange): string {
  const at = new Date(start);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return range === '24h' ? `${day} ${pad(at.getHours())}:00` : day;
}

function rowLine(row: UsageBreakdownRow, summary: UsageSummary): string {
  const name =
    summary.breakdown.by === 'day'
      ? bucketName(row.key, summary.range)
      : row.name;
  const tools = row.tools.map(usageToolName).join(', ');
  const where = row.session
    ? `${row.session.kind === 'run' ? 'agent run' : row.session.kind === 'conversation' ? 'chat' : 'session outside Ariadne'}${row.session.project ? ` in ${row.session.project}` : ''}`
    : plural(row.sessions, 'session');
  const id =
    row.opens?.kind === 'run' || row.opens?.kind === 'conversation'
      ? `, ${row.opens.kind} id: ${row.opens.id}`
      : '';
  return `- ${name}: ${plural(totalTokens(row.tokens), 'token')}, ${costWords(row.cost)} (${[where, tools].filter(Boolean).join(', ')}${id})`;
}

function planWords(plans: UsagePlans): string {
  const ratio = planRatio(plans);
  const worth = ratio === null ? '' : `, ${ratio}× what the plans cost`;
  return `Plans: ${usd(plans.usd)} a month for ${plural(plans.accounts, 'account')} with a price; this month's use (since ${utc(plans.monthStart)}) would have cost ${costWords(plans.cost)}${worth}.`;
}

/** What the filter picks, in words: `, Codex only, in Game`. */
export interface FilterWords {
  tool?: string;
  project?: string;
  account?: string;
  source?: 'ariadne' | 'outside';
}

function filterWords(filter: FilterWords): string {
  const parts = [
    filter.tool && `${filter.tool} only`,
    filter.project && `in ${filter.project}`,
    filter.account && `on ${filter.account}`,
    filter.source === 'ariadne' && 'only work done in Ariadne',
    filter.source === 'outside' && 'only use outside Ariadne',
  ].filter(Boolean);
  return parts.length === 0 ? '' : ` (${parts.join(', ')})`;
}

/**
 * The Usage view's numbers in words: the total, a line per tool, up to
 * `rows` lines of the breakdown, and the plans' comparison.
 */
export function summaryWords(
  summary: UsageSummary,
  filter: FilterWords,
  rows: number,
): string {
  const head = `AI usage in ${RANGE_WORDS[summary.range]}${filterWords(filter)}${summary.outside ? '' : '. Use outside Ariadne is not counted (Settings › Usage)'}.`;
  if (summary.turns === 0) return `${head}\nNothing was spent.`;
  const lines = [
    head,
    `Total: ${tokenWords(summary.tokens)}; ${costWords(summary.cost)}; ${plural(summary.sessions, 'session')}, ${plural(summary.turns, 'model turn')}.`,
    '',
    'By tool:',
    ...summary.tools.map(
      (tool) =>
        `- ${usageToolName(tool.tool)}: ${plural(totalTokens(tool.tokens), 'token')}, ${costWords(tool.cost)} (${plural(tool.sessions, 'session')})`,
    ),
  ];
  const shown = summary.breakdown.rows.slice(0, rows);
  if (summary.breakdown.by !== 'tool' && shown.length > 0) {
    lines.push('', `${BY_WORDS[summary.breakdown.by]}:`);
    lines.push(...shown.map((row) => rowLine(row, summary)));
    const left = summary.breakdown.rows.length - shown.length;
    if (left > 0)
      lines.push(`${plural(left, 'more row')}: ask with a larger limit.`);
  }
  if (summary.plans) lines.push('', planWords(summary.plans));
  return lines.join('\n');
}

/** An account's windows, one line each, under a line naming it. */
function accountLines(account: AccountLimits): string[] {
  const plan = account.plan ? ` (${account.plan})` : '';
  const lines = [
    `${usageToolName(account.tool)} · ${account.accountName}${plan}:`,
  ];
  if (account.windows.length === 0 && !account.problem)
    lines.push('- No limits reported yet: they show once the tool works.');
  for (const window of account.windows) {
    const used =
      window.usedPercent === null
        ? 'use unknown'
        : `${window.usedPercent}% used`;
    const resets = window.resetsAt ? `, resets ${utc(window.resetsAt)}` : '';
    lines.push(
      `- ${window.name}: ${used}${STATUS_WORDS[window.status]}${resets} (as of ${utc(window.asOf)})`,
    );
  }
  if (account.problem)
    lines.push(`- Could not read its limits: ${account.problem}`);
  return lines;
}

function hitLines(limits: UsageLimits): string[] {
  const span = RANGE_WORDS[limits.range];
  if (limits.hits.length === 0) return [`No limit was reached in ${span}.`];
  const lines = [`Limits reached in ${span}, newest first:`];
  for (const hit of limits.hits.slice(0, MAX_HITS)) {
    const reset = hit.resetsAt ? `, reset ${utc(hit.resetsAt)}` : '';
    const stopped =
      hit.runs > 0 ? `, stopped ${plural(hit.runs, 'agent run')}` : '';
    lines.push(
      `- ${utc(hit.reachedAt)} ${usageToolName(hit.tool)} · ${hit.accountName}: ${hit.window}${reset}${stopped}`,
    );
  }
  const left = limits.hits.length - MAX_HITS;
  if (left > 0) lines.push(`${plural(left, 'older one')} left out.`);
  return lines;
}

/** The Limits tab in words: each account's windows, then limits reached. */
export function limitsWords(limits: UsageLimits): string {
  const lines: string[] = [];
  if (limits.accounts.length === 0 && limits.unreported.length === 0)
    lines.push('No account reported limits or spent tokens in the last week.');
  for (const account of limits.accounts) lines.push(...accountLines(account));
  if (limits.unreported.length > 0) {
    lines.push('', 'Tools that report no limits, tokens spent:');
    for (const use of limits.unreported)
      lines.push(
        `- ${usageToolName(use.tool)}: ${plural(use.fiveHours, 'token')} in the last 5 hours, ${plural(use.week, 'token')} in the last 7 days`,
      );
  }
  return [...lines, '', ...hitLines(limits)].join('\n');
}
