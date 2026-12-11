import { describe, expect, it } from 'vitest';
import { claudeLimit, codexLimits, resetTime } from './limit-reports.ts';

const NOW = new Date('2026-12-11T16:58:00.000Z');
/** 18:30 UTC that day, in seconds, as both tools send it. */
const RESET_S = Date.parse('2026-12-11T18:30:00.000Z') / 1000;

describe('claudeLimit', () => {
  it('reads a window, its use and its reset from a rate_limit_event', () => {
    expect(
      claudeLimit(
        {
          status: 'allowed_warning',
          rateLimitType: 'five_hour',
          utilization: 0.42,
          resetsAt: RESET_S,
          surpassedThreshold: 0.4,
        },
        NOW,
      ),
    ).toEqual({
      window: 'five_hour',
      minutes: 300,
      label: null,
      usedPercent: 42,
      resetsAt: '2026-12-11T18:30:00.000Z',
      status: 'warning',
      plan: null,
    });
  });

  it('says a refused request reached the limit, and weeks last a week', () => {
    expect(
      claudeLimit({ status: 'rejected', rateLimitType: 'seven_day_opus' }, NOW),
    ).toMatchObject({
      window: 'seven_day_opus',
      minutes: 10_080,
      usedPercent: null,
      resetsAt: null,
      status: 'reached',
    });
  });

  it('keeps use between 0 and 100', () => {
    const used = (utilization: number) =>
      claudeLimit(
        { status: 'allowed', rateLimitType: 'seven_day', utilization },
        NOW,
      )?.usedPercent;
    expect(used(1.7)).toBe(100);
    expect(used(-0.2)).toBe(0);
  });

  it('takes nothing it cannot place', () => {
    expect(claudeLimit({ status: 'allowed' }, NOW)).toBeUndefined();
    expect(
      claudeLimit({ status: 'maybe', rateLimitType: 'five_hour' }, NOW),
    ).toBeUndefined();
    expect(
      claudeLimit(
        { status: 'allowed', rateLimitType: 'five hour; drop table' },
        NOW,
      ),
    ).toBeUndefined();
    expect(
      claudeLimit({ status: 'allowed', rateLimitType: 'x'.repeat(41) }, NOW),
    ).toBeUndefined();
    expect(claudeLimit(null, NOW)).toBeUndefined();
    expect(claudeLimit([1], NOW)).toBeUndefined();
  });
});

describe('resetTime', () => {
  it('reads seconds, and milliseconds should a tool switch', () => {
    expect(resetTime(RESET_S, NOW)).toBe('2026-12-11T18:30:00.000Z');
    expect(resetTime(RESET_S * 1000, NOW)).toBe('2026-12-11T18:30:00.000Z');
  });

  it('believes no reset that is missing, negative or years off', () => {
    expect(resetTime(undefined, NOW)).toBeNull();
    expect(resetTime(-5, NOW)).toBeNull();
    expect(resetTime(Number.NaN, NOW)).toBeNull();
    expect(resetTime('1765478000', NOW)).toBeNull();
    expect(resetTime(RESET_S + 3 * 365 * 86_400, NOW)).toBeNull();
  });
});

describe('codexLimits', () => {
  const window = (usedPercent: number, minutes: number | null) => ({
    usedPercent,
    windowDurationMins: minutes,
    resetsAt: RESET_S,
  });

  it("reads the plan's two windows from account/rateLimits/read", () => {
    const reports = codexLimits(
      {
        rateLimits: {
          limitId: 'codex',
          limitName: null,
          primary: window(91, 300),
          secondary: window(34, 10_080),
          credits: null,
          planType: 'pro',
        },
        rateLimitsByLimitId: null,
      },
      NOW,
    );
    expect(reports).toEqual([
      {
        window: 'codex:primary',
        minutes: 300,
        label: null,
        usedPercent: 91,
        resetsAt: '2026-12-11T18:30:00.000Z',
        status: 'allowed',
        plan: 'Pro plan',
      },
      {
        window: 'codex:secondary',
        minutes: 10_080,
        label: null,
        usedPercent: 34,
        resetsAt: '2026-12-11T18:30:00.000Z',
        status: 'allowed',
        plan: 'Pro plan',
      },
    ]);
  });

  it('says a full window reached its limit', () => {
    const [report] = codexLimits(
      { rateLimits: { primary: window(100, 300), secondary: null } },
      NOW,
    );
    expect(report).toMatchObject({ usedPercent: 100, status: 'reached' });
  });

  it('reads every limit by its id, naming the ones of its own', () => {
    const reports = codexLimits(
      {
        rateLimits: { primary: window(1, 300) },
        rateLimitsByLimitId: {
          codex: { limitId: 'codex', primary: window(10, 300) },
          codex_mini: {
            limitId: 'codex_mini',
            limitName: 'GPT-6\u0007 mini',
            secondary: window(5, 10_080),
          },
        },
      },
      NOW,
    );
    expect(
      reports.map(({ window: id, label, usedPercent }) => ({
        id,
        label,
        usedPercent,
      })),
    ).toEqual([
      { id: 'codex:primary', label: null, usedPercent: 10 },
      { id: 'codex_mini:secondary', label: 'GPT-6  mini', usedPercent: 5 },
    ]);
  });

  it('reads the windows an update names, and no more', () => {
    expect(
      codexLimits(
        {
          threadId: 'thread-1',
          rateLimits: { primary: null, secondary: window(40, null) },
        },
        NOW,
      ),
    ).toEqual([
      expect.objectContaining({
        window: 'codex:secondary',
        minutes: null,
        usedPercent: 40,
      }),
    ]);
  });

  it('bounds what it takes from Codex', () => {
    const many = Object.fromEntries(
      Array.from({ length: 30 }, (_, at) => [
        `limit${at}`,
        { primary: window(1, 300), secondary: window(2, 10_080) },
      ]),
    );
    expect(codexLimits({ rateLimitsByLimitId: many }, NOW)).toHaveLength(16);
    const [named] = codexLimits(
      {
        rateLimitsByLimitId: {
          other: { limitName: 'x'.repeat(500), primary: window(1, 300) },
        },
      },
      NOW,
    );
    expect(named?.label).toHaveLength(60);
    expect(
      codexLimits({ rateLimits: { primary: { usedPercent: 'lots' } } }, NOW),
    ).toEqual([]);
    expect(codexLimits('nonsense', NOW)).toEqual([]);
  });
});
