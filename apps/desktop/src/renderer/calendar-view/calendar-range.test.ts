// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  calendarKeyAct,
  inRange,
  parseCalendarRange,
  rangeDays,
  shiftRange,
} from './calendar-range.ts';

describe('the calendar range', () => {
  it('opens on a week unless another range was kept', () => {
    expect(parseCalendarRange(null)).toBe('week');
    expect(parseCalendarRange('day')).toBe('day');
    expect(parseCalendarRange('month')).toBe('month');
    expect(parseCalendarRange('year')).toBe('week');
  });

  it('shows a day, a week from Monday, or the weeks of a month', () => {
    expect(rangeDays('2026-12-10', 'day')).toEqual(['2026-12-10']);
    expect(rangeDays('2026-12-10', 'week')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    const month = rangeDays('2026-12-10', 'month');
    // December 2026 starts on a Tuesday and ends on a Thursday.
    expect(month[0]).toBe('2026-11-30');
    expect(month.at(-1)).toBe('2027-01-03');
    expect(month).toHaveLength(35);
  });

  it('moves by a day, a week or a month, keeping the day of the month', () => {
    expect(shiftRange('2026-12-31', 'day', 1)).toBe('2027-01-01');
    expect(shiftRange('2026-12-10', 'week', -1)).toBe('2026-12-03');
    expect(shiftRange('2026-12-10', 'month', 1)).toBe('2027-01-10');
    // January has 31 days, February 28: the last day stands in.
    expect(shiftRange('2027-01-31', 'month', 1)).toBe('2027-02-28');
    expect(shiftRange('2026-03-15', 'month', -3)).toBe('2025-12-15');
  });

  it('tells whether a day is shown', () => {
    expect(inRange('2026-12-13', '2026-12-10', 'week')).toBe(true);
    expect(inRange('2026-12-14', '2026-12-10', 'week')).toBe(false);
    expect(inRange('2026-12-01', '2026-12-10', 'month')).toBe(true);
    expect(inRange('2026-12-11', '2026-12-10', 'day')).toBe(false);
  });
});

describe('calendarKeyAct', () => {
  const press = (
    init: KeyboardEventInit,
    target: HTMLElement = document.createElement('button'),
  ) => {
    document.body.append(target);
    let act: ReturnType<typeof calendarKeyAct>;
    target.addEventListener(
      'keydown',
      (event) => (act = calendarKeyAct(event)),
    );
    target.dispatchEvent(
      new KeyboardEvent('keydown', { ...init, bubbles: true }),
    );
    target.remove();
    return act;
  };

  it('takes T, the arrows and D, W and M', () => {
    expect(press({ key: 't' })).toBe('today');
    expect(press({ key: 'T' })).toBe('today');
    expect(press({ key: 'ArrowLeft' })).toBe('previous');
    expect(press({ key: 'ArrowRight' })).toBe('next');
    expect(press({ key: 'd' })).toBe('day');
    expect(press({ key: 'w' })).toBe('week');
    expect(press({ key: 'm' })).toBe('month');
    expect(press({ key: 'x' })).toBeUndefined();
  });

  it('takes keys on a checkbox, such as a calendar shown', () => {
    const box = document.createElement('input');
    box.type = 'checkbox';
    expect(press({ key: 't' }, box)).toBe('today');
  });

  it('leaves keys in a dialog to the dialog', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const done = document.createElement('button');
    dialog.append(done);
    document.body.append(dialog);
    let act: ReturnType<typeof calendarKeyAct> = 'today';
    done.addEventListener('keydown', (event) => (act = calendarKeyAct(event)));
    done.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'w', bubbles: true }),
    );
    dialog.remove();
    expect(act).toBeUndefined();
  });

  it('leaves keys held with Ctrl, Alt or Shift, and keys typed in fields', () => {
    expect(press({ key: 't', ctrlKey: true })).toBeUndefined();
    expect(press({ key: 'ArrowLeft', shiftKey: true })).toBeUndefined();
    expect(press({ key: 'ArrowLeft', altKey: true })).toBeUndefined();
    expect(
      press({ key: 't' }, document.createElement('input')),
    ).toBeUndefined();
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.append(item);
    document.body.append(menu);
    let act: ReturnType<typeof calendarKeyAct> = 'today';
    item.addEventListener('keydown', (event) => (act = calendarKeyAct(event)));
    item.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    menu.remove();
    expect(act).toBeUndefined();
  });
});
