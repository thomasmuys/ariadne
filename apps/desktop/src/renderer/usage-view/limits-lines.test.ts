import type { AccountLimits, LimitWindow } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { accountCard, hitRow, waited, windowLine } from './limits-lines.ts';

const NOW = new Date('2026-12-11T16:58:00');
const local = (text: string) => new Date(text).toISOString();

const window = (extra: Partial<LimitWindow> = {}): LimitWindow => ({
  id: 'five_hour',
  name: 'Five hours',
  usedPercent: 42,
  resetsAt: local('2026-12-11T18:30:00'),
  status: 'allowed',
  asOf: local('2026-12-11T16:58:00'),
  ...extra,
});

describe('windowLine', () => {
  it('shows use, and when the window resets', () => {
    expect(windowLine(window(), NOW, 'en-GB')).toEqual({
      name: 'Five hours',
      percent: '42%',
      value: 42,
      level: 'normal',
      reset: 'Resets today 18:30',
      label: 'Five hours: 42% used, Resets today 18:30',
    });
  });

  it('stands out from 80 %, and more at the limit', () => {
    expect(windowLine(window({ usedPercent: 80 }), NOW, 'en-GB').level).toBe(
      'high',
    );
    expect(
      windowLine(
        window({ usedPercent: null, status: 'reached' }),
        NOW,
        'en-GB',
      ),
    ).toMatchObject({
      percent: '100%',
      value: 100,
      level: 'reached',
      label: 'Five hours: limit reached, Resets today 18:30',
    });
  });

  it('shows no old use once the window has reset', () => {
    expect(
      windowLine(
        window({ status: 'reached', resetsAt: local('2026-12-11T15:00:00') }),
        NOW,
        'en-GB',
      ),
    ).toMatchObject({
      percent: '–',
      value: 0,
      level: 'normal',
      reset: 'Reset today 15:00',
      label: 'Five hours: not reported since it reset, Reset today 15:00',
    });
  });

  it('names a reset tomorrow, within the week, and later', () => {
    const reset = (at: string) =>
      windowLine(window({ resetsAt: local(at) }), NOW, 'en-GB').reset;
    expect(reset('2026-12-12T09:00:00')).toBe('Resets tomorrow 09:00');
    expect(reset('2026-12-14T09:00:00')).toBe('Resets Mon 09:00');
    expect(reset('2026-12-20T09:00:00')).toBe('Resets 20 Dec 09:00');
  });
});

describe('accountCard and hitRow', () => {
  it('name an account only when it is more than its tool', () => {
    const account: AccountLimits = {
      tool: 'codex',
      account: 'codex',
      accountName: 'Codex',
      plan: 'Pro plan',
      windows: [],
      problem: null,
    };
    expect(accountCard(account, NOW, 'en-GB').detail).toBe('Pro plan');
    expect(
      accountCard({ ...account, accountName: 'Work' }, NOW, 'en-GB').detail,
    ).toBe('Work · Pro plan');
    expect(
      hitRow(
        {
          tool: 'codex',
          account: 'codex',
          accountName: 'Codex',
          window: 'Week',
          reachedAt: local('2026-12-10T10:00:00'),
          resetsAt: null,
          runs: 1,
        },
        NOW,
        'en-GB',
      ),
    ).toMatchObject({ account: 'Codex', waited: '–' });
  });
});

describe('waited', () => {
  it('says how long a limit lasted', () => {
    const from = '2026-12-08T14:12:00.000Z';
    expect(waited(from, '2026-12-08T14:24:00.000Z')).toBe('12 min');
    expect(waited(from, '2026-12-08T15:45:00.000Z')).toBe('1 h 33 min');
    expect(waited(from, '2026-12-08T16:12:00.000Z')).toBe('2 h');
    expect(waited(from, '2026-12-10T00:12:00.000Z')).toBe('1 day 10 h');
  });
});

describe('hitRow', () => {
  it('says until when a limit lasts while it does', () => {
    expect(
      hitRow(
        {
          tool: 'claude',
          account: 'claude',
          accountName: 'Personal',
          window: 'Week, Opus',
          reachedAt: local('2026-12-11T10:00:00'),
          resetsAt: local('2026-12-11T18:30:00'),
          runs: 0,
        },
        NOW,
        'en-GB',
      ),
    ).toEqual({
      account: 'Claude Code · Personal',
      window: 'Week, Opus',
      reached: 'Today 10:00',
      waited: 'Until today 18:30',
      runs: '0',
    });
  });
});
