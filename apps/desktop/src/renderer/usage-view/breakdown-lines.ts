import { plural } from '../plural.ts';
import {
  MAX_TOP_SESSIONS,
  totalTokens,
  usageToolName,
  type UsageBreakdownBy,
  type UsageBreakdownRow,
  type UsageOpens,
  type UsageSummary,
} from '@ariadne/contracts';
import {
  bucketLabel,
  costFigure,
  percent,
  TOOL_COLORS,
  tokensShort,
  type UsageTab,
} from './usage-figures.ts';

/*
 * The Usage view's Breakdown in words, apart from the DOM: a line per
 * model, project, tool, account, day, or run and chat, in the order and
 * measure the view counts in, and the same lines as CSV.
 */

export const BREAKDOWN_TABS = [
  'model',
  'project',
  'tool',
  'account',
  'day',
  'top',
] as const satisfies readonly UsageBreakdownBy[];

/** Each breakdown's name on its switch and as its column's heading. */
export const BREAKDOWN_LABELS: Record<UsageBreakdownBy, string> = {
  model: 'Model',
  project: 'Project',
  tool: 'Tool',
  account: 'Account',
  day: 'Day',
  top: 'Top runs',
};

/** The heading over the names, where it says more than the switch. */
const COLUMN_HEADINGS: Record<UsageBreakdownBy, string> = {
  ...BREAKDOWN_LABELS,
  top: 'Run or chat',
};

export function columnHeading(by: UsageBreakdownBy, hourly: boolean): string {
  return by === 'day' && hourly ? 'Hour' : COLUMN_HEADINGS[by];
}

export interface BreakdownLine {
  key: string;
  name: string;
  /** What else to know: its tools, its sessions, its project. */
  detail: string;
  /** The colour role of the tool that spent most in it. */
  color: string;
  cost: string;
  /** Its share of the whole in what the view counts; '—' for none. */
  share: string;
  tokens: string;
  /** Its bar, against the largest line's, 0 to 1. */
  bar: number;
  opens: UsageOpens | null;
  /** What the CSV says of it. */
  row: UsageBreakdownRow;
}

const KIND_WORDS = {
  run: 'Agent run',
  conversation: 'Chat',
  session: 'Session',
} as const;

const toolCount = (count: number) => plural(count, 'tool');

function detailOf(by: UsageBreakdownBy, row: UsageBreakdownRow): string {
  const sessions = plural(row.sessions, 'session');
  const tools = row.tools.map(usageToolName).join(', ');
  switch (by) {
    case 'model':
      return tools;
    case 'project':
      return `${toolCount(row.tools.length)} · ${sessions}`;
    case 'tool':
    case 'day':
      return sessions;
    case 'account':
      return `${tools} · ${sessions}`;
    case 'top': {
      const kind = row.session?.kind ?? 'session';
      const project = row.session?.project;
      // A tool's own session is named Session already.
      return [kind === 'session' ? '' : KIND_WORDS[kind], tools, project]
        .filter((part) => part)
        .join(' · ');
    }
  }
}

/** The measure the view counts in. */
function measure(
  tab: UsageTab,
  row: Pick<UsageBreakdownRow, 'cost' | 'tokens'>,
) {
  return tab === 'cost' ? row.cost.usd : totalTokens(row.tokens);
}

/**
 * The summary's breakdown as lines, the largest first in what `tab`
 * counts (days stay newest first), with each one's share of the whole.
 */
export function breakdownLines(
  summary: UsageSummary,
  tab: UsageTab,
): BreakdownLine[] {
  const { by, rows } = summary.breakdown;
  const whole = measure(tab, summary);
  const ordered =
    by === 'day'
      ? rows
      : [...rows]
          .sort((a, b) => measure(tab, b) - measure(tab, a))
          .slice(0, by === 'top' ? MAX_TOP_SESSIONS : undefined);
  const largest = Math.max(0, ...ordered.map((row) => measure(tab, row)));
  const hourly = summary.range === '24h';
  return ordered.map((row) => {
    const part = measure(tab, row);
    const priced = tab === 'tokens' || row.cost.pricedTokens > 0;
    return {
      key: row.key,
      name: by === 'day' ? bucketLabel(row.key, hourly) : row.name,
      detail: detailOf(by, row),
      color: TOOL_COLORS[row.tools[0] ?? 'claude'],
      cost: costFigure(row.cost),
      share: priced && whole > 0 ? percent.format(part / whole) : '—',
      tokens: tokensShort(totalTokens(row.tokens)),
      bar: largest > 0 ? part / largest : 0,
      opens: row.opens,
      row,
    };
  });
}

/**
 * A spreadsheet cell: quoted when it holds a comma, quote or line break,
 * and with a `'` before text a spreadsheet would run as a formula (a
 * project or chat named `=HYPERLINK(…)`).
 */
function cell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Dollars to a hundredth of a cent, as a spreadsheet adds them. */
const dollars = (usd: number) => Math.round(usd * 10_000) / 10_000;

/** A day as a spreadsheet reads it: `2026-12-10`, or with its hour. */
function dayCell(start: string, hourly: boolean): string {
  const date = new Date(start);
  const pad = (number: number) => String(number).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return hourly
    ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : day;
}

/**
 * The lines shown as CSV, in their order: the name, its details, its cost
 * at API prices in dollars (empty when nothing in it had a price), its
 * share as a percentage, and its tokens by type.
 */
export function breakdownCsv(
  summary: UsageSummary,
  lines: readonly BreakdownLine[],
  tab: UsageTab,
): string {
  const { by } = summary.breakdown;
  const hourly = summary.range === '24h';
  const top = by === 'top';
  const head = [
    columnHeading(by, hourly),
    ...(top ? ['Kind', 'Project'] : []),
    'Tools',
    'Sessions',
    'Cost (USD)',
    `Share of ${tab === 'cost' ? 'cost' : 'tokens'} (%)`,
    'Tokens',
    'Input',
    'Cache read',
    'Cache write',
    'Output',
    'Reasoning',
  ];
  const whole = measure(tab, summary);
  const body = lines.map(({ row }) => {
    const priced = row.cost.pricedTokens > 0;
    const share =
      (tab === 'tokens' || priced) && whole > 0
        ? Math.round((measure(tab, row) / whole) * 1000) / 10
        : '';
    return [
      by === 'day' ? dayCell(row.key, hourly) : row.name,
      ...(top
        ? [
            KIND_WORDS[row.session?.kind ?? 'session'],
            row.session?.project ?? '',
          ]
        : []),
      row.tools.map(usageToolName).join(', '),
      row.sessions,
      priced ? dollars(row.cost.usd) : '',
      share,
      totalTokens(row.tokens),
      row.tokens.input,
      row.tokens.cacheRead,
      row.tokens.cacheWrite,
      row.tokens.output,
      row.tokens.reasoning,
    ];
  });
  return [head, ...body]
    .map((line) => line.map(cell).join(','))
    .join('\r\n')
    .concat('\r\n');
}
