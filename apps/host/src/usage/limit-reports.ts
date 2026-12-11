import type { LimitStatus } from '@ariadne/contracts';
import { planName } from '../account-text.ts';

/*
 * What Claude Code and Codex say about their plan's usage windows, read
 * into one shape. Both come from the tools' own messages, so every field
 * is checked and bounded: nothing they send is trusted.
 */

/** One window as a tool reported it. */
export interface LimitReport {
  /** The tool's own id for it, such as `five_hour` or `codex:primary`. */
  window: string;
  /** How long it is, in minutes, when the tool says. */
  minutes: number | null;
  /** The tool's name for a limit of its own, such as a model's. */
  label: string | null;
  /** 0 to 100; null when the tool did not say. */
  usedPercent: number | null;
  /** As `toISOString` writes it; null when the tool did not say. */
  resetsAt: string | null;
  status: LimitStatus;
  /** The account's plan, in words, when the tool says. */
  plan: string | null;
}

/** Most windows taken from one message; tools send two to five. */
export const MAX_REPORTS = 16;
/** Most limits of its own Codex may name in one answer. */
const MAX_CODEX_LIMITS = 8;
const MAX_LABEL_CHARS = 60;
const FIVE_HOURS = 300;
const WEEK = 7 * 24 * 60;
/** Ids the tools give windows and limits: short, plain words. */
const ID = /^[a-z0-9_-]{1,40}$/i;
/** Resets further off than this are not believed. */
const MAX_AHEAD_MS = 400 * 24 * 3_600_000;

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Use in percent, between 0 and 100, to the hundredth. */
const percent = (value: number | undefined): number | null =>
  value === undefined
    ? null
    : Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;

/**
 * A reset time a tool sent: seconds since 1970 (both tools' unit), or
 * milliseconds should one switch. Null for anything not believable.
 */
export function resetTime(value: unknown, now: Date): string | null {
  const number = finite(value);
  if (number === undefined || number <= 0) return null;
  const ms = number < 1e11 ? number * 1000 : number;
  if (ms > now.getTime() + MAX_AHEAD_MS) return null;
  return new Date(ms).toISOString();
}

/** A label from a tool, cut and without control characters. */
function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex -- control characters are what is removed
  const plain = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return plain === '' ? null : plain.slice(0, MAX_LABEL_CHARS);
}

const CLAUDE_STATUS: Record<string, LimitStatus> = {
  allowed: 'allowed',
  allowed_warning: 'warning',
  rejected: 'reached',
};

/**
 * Claude Code's `rate_limit_event` (`rate_limit_info`): one window's
 * status, how much of it is used (0 to 1) and when it resets. Undefined
 * when it names no window or no status Ariadne knows.
 */
export function claudeLimit(
  info: unknown,
  now: Date = new Date(),
): LimitReport | undefined {
  const data = record(info);
  if (!data) return undefined;
  const { rateLimitType: window, status } = data;
  if (typeof window !== 'string' || !ID.test(window)) return undefined;
  const known = typeof status === 'string' ? CLAUDE_STATUS[status] : undefined;
  if (!known) return undefined;
  const utilization = finite(data['utilization']);
  return {
    window,
    minutes:
      window === 'five_hour'
        ? FIVE_HOURS
        : window.startsWith('seven_day')
          ? WEEK
          : null,
    label: null,
    usedPercent: percent(
      utilization === undefined ? undefined : utilization * 100,
    ),
    resetsAt: resetTime(data['resetsAt'], now),
    status: known,
    plan: null,
  };
}

/** One of a Codex limit's windows: primary (short) or secondary (long). */
function codexWindow(
  value: unknown,
  limit: { id: string; label: string | null },
  which: 'primary' | 'secondary',
  now: Date,
): LimitReport | undefined {
  const data = record(value);
  const used = finite(data?.['usedPercent']);
  if (!data || used === undefined) return undefined;
  const minutes = finite(data['windowDurationMins']);
  const usedPercent = percent(used);
  return {
    window: `${limit.id}:${which}`,
    minutes:
      minutes !== undefined && minutes > 0 && minutes <= 366 * 24 * 60
        ? Math.round(minutes)
        : null,
    label: limit.id === 'codex' ? null : limit.label,
    usedPercent,
    resetsAt: resetTime(data['resetsAt'], now),
    status: usedPercent === 100 ? 'reached' : 'allowed',
    plan: null,
  };
}

/** The windows of one Codex `RateLimitSnapshot`. */
function codexSnapshot(
  value: unknown,
  fallbackId: string,
  now: Date,
): LimitReport[] {
  const data = record(value);
  if (!data) return [];
  const id =
    typeof data['limitId'] === 'string' && ID.test(data['limitId'])
      ? data['limitId']
      : fallbackId;
  const limit = { id, label: label(data['limitName']) };
  const plan =
    typeof data['planType'] === 'string'
      ? (planName(data['planType'].slice(0, 40)) ?? null)
      : null;
  const windows = [
    codexWindow(data['primary'], limit, 'primary', now),
    codexWindow(data['secondary'], limit, 'secondary', now),
  ].filter((window) => window !== undefined);
  return windows.map((window) => ({ ...window, plan }));
}

/**
 * Codex's windows from `account/rateLimits/read` or a
 * `account/rateLimits/updated` notification: every limit it names
 * (`rateLimitsByLimitId`), or else its one `rateLimits`. An update names
 * only what changed; windows it leaves out keep what was last reported.
 */
export function codexLimits(
  answer: unknown,
  now: Date = new Date(),
): LimitReport[] {
  const data = record(answer);
  if (!data) return [];
  const byId = record(data['rateLimitsByLimitId']);
  if (byId) {
    const reports = Object.entries(byId)
      .filter(([id]) => ID.test(id))
      .slice(0, MAX_CODEX_LIMITS)
      .flatMap(([id, snapshot]) => codexSnapshot(snapshot, id, now));
    if (reports.length > 0) return reports.slice(0, MAX_REPORTS);
  }
  return codexSnapshot(data['rateLimits'], 'codex', now);
}
