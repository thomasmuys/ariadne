import { describe, expect, it } from 'vitest';
import {
  MAX_TOOLTIP_CHARS,
  trayStatus,
  type TrayInputs,
} from './tray-status.ts';

/** Thursday 10 December 2026, 14:00 local time. */
const now = new Date(2026, 11, 10, 14);
const time = (date: Date) =>
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

const quiet: TrayInputs = {
  host: 'connected',
  waiting: [],
  working: 0,
  nextReminder: null,
  update: null,
  pause: { paused: false },
  now,
};
const status = (change: Partial<TrayInputs>) =>
  trayStatus({ ...quiet, ...change }, time);
const run = (n: number) => ({ id: `run-${n}`, title: `Run ${n}` });

describe('trayStatus', () => {
  it('shows the plain icon and name when nothing needs the user', () => {
    expect(status({})).toEqual({
      icon: 'normal',
      tooltip: 'Ariadne',
      needs: [],
      activity: null,
      update: null,
      paused: null,
    });
  });

  it('puts a red dot and a line per run that waits on the user', () => {
    const one = status({ waiting: [run(1)] });
    expect(one.icon).toBe('attention');
    expect(one.needs).toEqual([{ label: 'Run 1 needs you', runId: 'run-1' }]);
    expect(one.tooltip).toBe('Ariadne · Run 1 needs you');

    const five = status({ waiting: [1, 2, 3, 4, 5].map(run) });
    expect(five.needs.map((line) => line.label)).toEqual([
      'Run 1 needs you',
      'Run 2 needs you',
      'Run 3 needs you',
      '2 more need you',
    ]);
    expect(five.needs.at(-1)?.runId).toBe('run-4');
    expect(five.tooltip).toBe('Ariadne · 5 agent runs need you');
  });

  it('says how many runs work and when the next reminder comes', () => {
    const today = new Date(2026, 11, 10, 16, 30).toISOString();
    expect(status({ working: 2, nextReminder: today }).activity).toBe(
      '2 agent runs working · next reminder 16:30',
    );
    expect(status({ working: 1 }).activity).toBe('1 agent run working');
    const tomorrow = new Date(2026, 11, 11, 9).toISOString();
    expect(status({ nextReminder: tomorrow }).activity).toBe(
      'Next reminder tomorrow 09:00',
    );
    const monday = new Date(2026, 11, 14, 9).toISOString();
    expect(status({ nextReminder: monday }).activity).toBe(
      'Next reminder Mon 09:00',
    );
    expect(status({ working: 2 }).icon).toBe('normal');
  });

  it('offers a ready update with a red dot, and shows one on its way', () => {
    const ready = status({ update: { status: 'ready', version: '0.1.250' } });
    expect(ready.icon).toBe('attention');
    expect(ready.update).toEqual({
      label: 'Restart to update to build 250',
      enabled: true,
    });
    expect(ready.tooltip).toBe('Ariadne · update ready');
    const downloading = status({
      update: { status: 'downloading', version: '0.1.250' },
    });
    expect(downloading.icon).toBe('normal');
    expect(downloading.update).toEqual({
      label: 'Downloading build 250…',
      enabled: false,
    });
  });

  it('greys the icon and hides runs while the service restarts', () => {
    expect(status({ host: 'starting' }).activity).toBe(
      'Starting the background service…',
    );
    const away = status({
      host: 'restarting',
      waiting: [run(1)],
      working: 3,
    });
    expect(away.icon).toBe('away');
    expect(away.needs).toEqual([]);
    expect(away.activity).toBe('Restarting the background service…');
    expect(away.tooltip).toBe('Ariadne · Restarting the background service…');
  });

  it('says until when notifications are paused', () => {
    const until = new Date(2026, 11, 10, 15).toISOString();
    expect(status({ pause: { paused: true, until } }).paused).toBe(
      'Notifications paused until 15:00',
    );
    expect(status({ pause: { paused: true, until: null } }).tooltip).toBe(
      'Ariadne · Notifications paused',
    );
  });

  it('keeps the tooltip and run names short', () => {
    const long = { id: 'run-x', title: 'x'.repeat(300) };
    const result = status({
      waiting: [long],
      working: 4,
      nextReminder: now.toISOString(),
      update: { status: 'ready', version: '0.1.9' },
      pause: { paused: true, until: null },
    });
    expect(result.tooltip.length).toBeLessThanOrEqual(MAX_TOOLTIP_CHARS);
    expect(result.needs[0]?.label.length).toBeLessThan(60);
  });
});
