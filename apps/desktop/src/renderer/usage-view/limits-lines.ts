import {
  usageToolName,
  type AccountLimits,
  type LimitHit,
  type LimitWindow,
  type UnreportedUse,
  type UsageLimits,
  type UsageRange,
} from '@ariadne/contracts';
import { versionTime } from '../history.ts';
import { resetWhen } from '../usage/reset-time.ts';
import { plural } from '../plural.ts';
import { RANGE_LABELS, TOOL_COLORS, tokensShort } from './usage-figures.ts';

/*
 * What the Limits tab says about each account's usage windows and the
 * limits reached, worked out apart from the DOM.
 */

/** Use from which a meter stands out. */
const HIGH_USE = 80;

/** How a window's meter looks: as its tool's, close to the limit, or at it. */
type MeterLevel = 'normal' | 'high' | 'reached';

export interface WindowLine {
  name: string;
  /** "42%", or "–" when the tool did not say or it has reset since. */
  percent: string;
  /** 0 to 100, for the meter; 0 when unknown. */
  value: number;
  level: MeterLevel;
  /** "Resets today 18:30", "Reset today 18:30", or "". */
  reset: string;
  /** The whole line in words, for screen readers. */
  label: string;
}

export interface AccountCard {
  key: string;
  tool: string;
  /** The tool's colour role, for its swatch and meters. */
  color: string;
  /** "Personal · Pro plan". */
  detail: string;
  /** "as of 16:58", or "" before any report. */
  asOf: string;
  windows: WindowLine[];
  /** What to say in place of windows, or why they could not be read. */
  note: string;
}

const percentText = (value: number) =>
  `${Number.isInteger(value) ? value : value.toFixed(1)}%`;

/** Where a window stands now: what is used, and whether it is full. */
function standing(window: LimitWindow, now: Date) {
  const passed =
    window.resetsAt !== null && Date.parse(window.resetsAt) <= now.getTime();
  // Once a window resets, what was used before says nothing of it now.
  const used = passed ? null : window.usedPercent;
  const reached = !passed && window.status === 'reached';
  const level: MeterLevel = reached
    ? 'reached'
    : used !== null && used >= HIGH_USE
      ? 'high'
      : 'normal';
  return { passed, used, reached, level };
}

/** Its use in words, for screen readers. */
function stateWords({
  passed,
  used,
  reached,
}: ReturnType<typeof standing>): string {
  if (reached) return 'limit reached';
  if (used !== null) return `${percentText(used)} used`;
  return passed ? 'not reported since it reset' : 'use not reported';
}

/** One window's meter line. */
export function windowLine(
  window: LimitWindow,
  now: Date,
  locale?: string,
): WindowLine {
  const state = standing(window, now);
  const { passed, used, reached, level } = state;
  const when = window.resetsAt && resetWhen(window.resetsAt, now, locale);
  const reset = when ? `${passed ? 'Reset' : 'Resets'} ${when}` : '';
  return {
    name: window.name,
    percent: used !== null ? percentText(used) : reached ? '100%' : '–',
    value: reached ? 100 : (used ?? 0),
    level,
    reset,
    label: [`${window.name}: ${stateWords(state)}`, reset]
      .filter(Boolean)
      .join(', '),
  };
}

/** When a window was reported: "16:58", "yesterday 09:10", "3 Dec 14:02". */
function asOfTime(iso: string, now: Date, locale?: string): string {
  return versionTime(iso, now, locale)
    .replace(/^Today /, '')
    .replace(/^Yesterday/, 'yesterday');
}

/**
 * An account's name, or nothing when it is only its tool's (a default
 * connection is named after its tool): "Claude Code · Claude Code" says
 * nothing twice.
 */
function ownName(tool: AccountLimits['tool'], name: string): string {
  return name === usageToolName(tool) ? '' : name;
}

/** What a tool says between reports, by tool. */
const NOT_YET: Record<AccountLimits['tool'], string> = {
  claude:
    'Claude Code hasn’t reported this account’s limits yet. They show after its next run or chat.',
  codex:
    'Codex hasn’t reported this account’s limits yet. They show after its next run, or when Codex can be asked.',
};

/** One account's card: its windows, newest report first in "as of". */
export function accountCard(
  account: AccountLimits,
  now: Date,
  locale?: string,
): AccountCard {
  const newest = account.windows.reduce<string | undefined>(
    (latest, window) =>
      latest === undefined || window.asOf > latest ? window.asOf : latest,
    undefined,
  );
  return {
    key: `${account.tool} ${account.account}`,
    tool: usageToolName(account.tool),
    color: TOOL_COLORS[account.tool],
    detail: [ownName(account.tool, account.accountName), account.plan]
      .filter(Boolean)
      .join(' · '),
    asOf: newest ? `as of ${asOfTime(newest, now, locale)}` : '',
    windows: account.windows.map((window) => windowLine(window, now, locale)),
    note:
      account.problem ??
      (account.windows.length === 0 ? NOT_YET[account.tool] : ''),
  };
}

/** The tools that report no limits, with what they spent lately. */
export function unreportedCard(
  unreported: readonly UnreportedUse[],
): { title: string; text: string } | undefined {
  if (unreported.length === 0) return undefined;
  const names = unreported.map((use) => usageToolName(use.tool));
  const fiveHours = unreported.reduce((sum, use) => sum + use.fiveHours, 0);
  const week = unreported.reduce((sum, use) => sum + use.week, 0);
  const these =
    unreported.length === 1
      ? 'This tool doesn’t report its limits.'
      : 'These tools don’t report their limits.';
  return {
    title: names.join(', '),
    text: `${these} Use in the last five hours: ${tokensShort(fiveHours)} tokens · last 7 days: ${tokensShort(week)} tokens.`,
  };
}

/** How long from `from` to `to`: "1 h 33 min", "1 day 10 h", "12 min". */
export function waited(from: string, to: string): string {
  const minutes = Math.max(
    0,
    Math.round((Date.parse(to) - Date.parse(from)) / 60_000),
  );
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return `${plural(days, 'day')}${hours ? ` ${hours} h` : ''}`;
  if (hours > 0) return `${hours} h${rest ? ` ${rest} min` : ''}`;
  return `${rest} min`;
}

export interface HitRow {
  account: string;
  window: string;
  reached: string;
  /** How long until it reset; "Until 18:30" while it hasn't. */
  waited: string;
  runs: string;
}

/** A reached limit as a row of the list. */
export function hitRow(hit: LimitHit, now: Date, locale?: string): HitRow {
  const resetsAt = hit.resetsAt;
  return {
    account: [usageToolName(hit.tool), ownName(hit.tool, hit.accountName)]
      .filter(Boolean)
      .join(' · '),
    window: hit.window,
    reached: versionTime(hit.reachedAt, now, locale),
    waited:
      resetsAt === null
        ? '–'
        : Date.parse(resetsAt) > now.getTime()
          ? `Until ${resetWhen(resetsAt, now, locale)}`
          : waited(hit.reachedAt, resetsAt),
    runs: String(hit.runs),
  };
}

/** The list's heading: "Limits reached in the last 30 days". */
export function hitsTitle(range: UsageRange): string {
  return `Limits reached in the last ${RANGE_LABELS[range]}`;
}

/** What the tab says when there is nothing to show at all. */
export function limitsEmpty(limits: UsageLimits): string | undefined {
  return limits.accounts.length === 0 && limits.unreported.length === 0
    ? 'No limits to show yet. Claude Code and Codex report their plan’s five-hour and weekly windows as they work: run an agent or ask the assistant, and they show here.'
    : undefined;
}
