// @vitest-environment happy-dom
import { localDay } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatePicker, DatePicker } from './date-picker.ts';
import { shortDay } from './short-day.ts';
import {
  addMonthsKeepingDate,
  isDay,
  movedDay,
  quickDays,
  readTyped,
} from './parts/days.ts';

// Thursday 10 December 2026.
const TODAY = '2026-12-10';

function setup(options: { value?: string; clearable?: boolean } = {}) {
  const picker = createDatePicker({
    label: 'Due date',
    today: () => TODAY,
    ...options,
  });
  document.body.append(picker);
  const changes: string[] = [];
  picker.addEventListener('change', () => changes.push(picker.value));
  picker.focus();
  return { picker, changes };
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
  );
const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const input = () => panel()!.querySelector('input')!;
const preview = () => panel()!.querySelector('.date-picker-preview')!;
const type = (text: string) => {
  input().value = text;
  input().dispatchEvent(new Event('input'));
};
const cell = (day: string) =>
  panel()!.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;
const focusedDay = () =>
  (document.activeElement as HTMLElement | null)?.dataset.day;

afterEach(() => document.body.replaceChildren());

describe('date picker', () => {
  it('reads like a date input: value, change, and none for a non-day', () => {
    const { picker } = setup({ value: '2026-12-14' });
    expect(picker).toBeInstanceOf(DatePicker);
    expect(picker.value).toBe('2026-12-14');
    expect(picker.textContent).toBe(shortDay('2026-12-14', TODAY));
    picker.value = '2026-02-30';
    expect(picker.value).toBe('');
    expect(picker.dataset.empty).toBe('true');
    expect(picker.textContent).toBe('No date');
  });

  // Voice control finds a button by the words it shows (axe's
  // label-content-name-mismatch); the popover is named for what it sets.
  it('starts its name with the words it shows, then what it sets', () => {
    const { picker } = setup({ value: '2026-12-14' });
    picker.label = 'T-1 due date';
    expect(picker.getAttribute('aria-label')).toBe(
      `${shortDay('2026-12-14', TODAY)}, T-1 due date`,
    );
    picker.value = '';
    expect(picker.getAttribute('aria-label')).toBe('No date, T-1 due date');
    picker.click();
    expect(panel()?.getAttribute('aria-label')).toBe('T-1 due date');
    picker.close();
    // A name that already holds the words shown is kept as it is.
    picker.label = 'No date set for T-1';
    expect(picker.getAttribute('aria-label')).toBe('No date set for T-1');
  });

  it('takes only its label while it shows no words', () => {
    const picker = createDatePicker({ label: 'T-1 Launch', placeholder: '—' });
    expect(picker.getAttribute('aria-label')).toBe('T-1 Launch');
    picker.value = '2026-12-14';
    expect(picker.getAttribute('aria-label')).toBe(
      `${shortDay('2026-12-14', localDay(new Date()))}, T-1 Launch`,
    );
  });

  it('opens on a click with the words field focused, and Esc goes back', () => {
    const { picker, changes } = setup();
    picker.click();
    expect(picker.getAttribute('aria-expanded')).toBe('true');
    expect(panel()?.getAttribute('aria-label')).toBe('Due date');
    expect(document.activeElement).toBe(input());
    press(input(), 'Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(picker);
    expect(changes).toEqual([]);
  });

  it('shows the day typed words mean, and Enter sets it', () => {
    const { picker, changes } = setup();
    picker.click();
    type('fri');
    expect(preview().textContent).toContain('2026');
    expect(preview().textContent).toContain('11');
    expect(cell('2026-12-11').tabIndex).toBe(0);
    press(input(), 'Enter');
    expect(changes).toEqual(['2026-12-11']);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(picker);
  });

  it('turns the month to the day typed', () => {
    const { picker, changes } = setup();
    picker.click();
    type('next month');
    expect(cell('2027-01-01')).not.toBeNull();
    type('14 dec');
    press(input(), 'Enter');
    expect(changes).toEqual(['2026-12-14']);
  });

  it('says when words name no day, and Enter keeps it open', () => {
    const { picker, changes } = setup();
    picker.click();
    type('soonish');
    // Red only once Enter finds no day, not under each letter typed.
    expect(input().hasAttribute('aria-invalid')).toBe(false);
    expect(preview().textContent).toContain('soonish');
    press(input(), 'Enter');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(panel()).not.toBeNull();
    expect(changes).toEqual([]);
  });

  it('opens with a key typed on the closed field', () => {
    const { picker, changes } = setup();
    press(picker, 't');
    expect(input().value).toBe('t');
    type('tomorrow');
    press(input(), 'Enter');
    expect(changes).toEqual(['2026-12-11']);
  });

  it('moves by day and week with the arrows, a month with Page Down', () => {
    const { picker, changes } = setup({ value: '2026-12-10' });
    picker.click();
    press(input(), 'ArrowDown');
    expect(focusedDay()).toBe('2026-12-10');
    press(document.activeElement!, 'ArrowRight');
    expect(focusedDay()).toBe('2026-12-11');
    press(document.activeElement!, 'ArrowDown');
    expect(focusedDay()).toBe('2026-12-18');
    press(document.activeElement!, 'PageDown');
    expect(focusedDay()).toBe('2027-01-18');
    press(document.activeElement!, 'Enter');
    expect(changes).toEqual(['2027-01-18']);
  });

  it('marks today and the day set in the grid', () => {
    const { picker } = setup({ value: '2026-12-14' });
    picker.click();
    expect(cell(TODAY).getAttribute('aria-current')).toBe('date');
    expect(cell('2026-12-14').getAttribute('aria-selected')).toBe('true');
    expect(cell('2026-12-14').tabIndex).toBe(0);
    expect(cell('2026-11-30').dataset.outside).toBe('true');
  });

  it('sets a quick day or No date, and clears with Delete', () => {
    const { picker, changes } = setup({ value: '2026-12-14' });
    picker.click();
    const choices = [...panel()!.querySelectorAll('button.date-picker-choice')];
    expect(choices.map((c) => c.firstChild?.textContent)).toEqual([
      'Today',
      'Tomorrow',
      'Next week',
      'No date',
    ]);
    (choices[3] as HTMLElement).click();
    expect(changes).toEqual(['']);
    picker.value = '2026-12-14';
    press(picker, 'Delete');
    expect(changes).toEqual(['', '']);
  });

  it('offers no way to clear a date that is needed', () => {
    const { picker, changes } = setup({
      value: '2026-12-14',
      clearable: false,
    });
    press(picker, 'Delete');
    picker.click();
    expect(panel()!.textContent).not.toContain('No date');
    type('none');
    press(input(), 'Enter');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(changes).toEqual([]);
  });

  it('keeps keys inside: Tab wraps and nothing reaches the row behind', () => {
    const { picker } = setup();
    const heard: string[] = [];
    document.body.addEventListener('keydown', (e) => heard.push(e.key));
    picker.click();
    press(input(), 'Tab', { shiftKey: true });
    expect(focusedDay()).toBe(TODAY);
    press(document.activeElement!, 'Tab');
    expect(document.activeElement).toBe(input());
    press(input(), 'Delete');
    expect(heard).toEqual([]);
  });

  it('closes when the button is taken out or turned off', () => {
    const { picker } = setup();
    picker.click();
    picker.disabled = true;
    expect(panel()).toBeNull();
    picker.disabled = false;
    picker.click();
    let closed = 0;
    picker.addEventListener('close', () => (closed += 1));
    picker.remove();
    expect(panel()).toBeNull();
    expect(closed).toBe(1);
  });
});

describe('date picker in other places', () => {
  it('stands for several days: every pick fires, No date too', () => {
    const picker = createDatePicker({ today: () => TODAY, mixed: true });
    document.body.append(picker);
    const changes: string[] = [];
    picker.addEventListener('change', () => changes.push(picker.value));
    picker.click();
    (
      panel()!.querySelector(
        'button.date-picker-choice:last-child',
      ) as HTMLElement
    ).click();
    picker.click();
    type('none');
    press(input(), 'Enter');
    expect(changes).toEqual(['', '']);
  });

  it('stays shut while busy (aria-disabled)', () => {
    const { picker } = setup();
    picker.setAttribute('aria-disabled', 'true');
    picker.click();
    press(picker, 'f');
    expect(panel()).toBeNull();
  });

  it('gives the focus back when a scroll closes it', () => {
    const { picker } = setup();
    picker.click();
    expect(document.activeElement).toBe(input());
    document.dispatchEvent(new Event('scroll'));
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(picker);
  });

  it('keeps a draggable card from dragging while open', () => {
    const card = document.createElement('li');
    card.setAttribute('draggable', 'true');
    document.body.append(card);
    const picker = createDatePicker({ today: () => TODAY });
    card.append(picker);
    picker.click();
    expect(card.getAttribute('draggable')).toBe('false');
    press(input(), 'Escape');
    expect(card.getAttribute('draggable')).toBe('true');
  });
});

describe('date picker days', () => {
  it('reads words, No date and nonsense', () => {
    expect(readTyped('  In 3 Days ', TODAY)).toEqual({
      kind: 'day',
      day: '2026-12-13',
    });
    expect(readTyped('no date', TODAY)).toEqual({ kind: 'none' });
    expect(readTyped('', TODAY)).toEqual({ kind: 'empty' });
    expect(readTyped('later', TODAY)).toEqual({ kind: 'unknown' });
  });

  it('moves the keys by day, week, week end and month', () => {
    expect(movedDay('2026-12-31', 'ArrowRight', false)).toBe('2027-01-01');
    expect(movedDay('2026-12-10', 'ArrowUp', false)).toBe('2026-12-03');
    expect(movedDay('2026-12-10', 'Home', false)).toBe('2026-12-07');
    expect(movedDay('2026-12-10', 'End', false)).toBe('2026-12-13');
    expect(movedDay('2027-01-31', 'PageDown', false)).toBe('2027-02-28');
    expect(movedDay('2026-12-10', 'PageUp', true)).toBe('2025-12-10');
    expect(movedDay('2026-12-10', 'x', false)).toBeUndefined();
    expect(addMonthsKeepingDate('2024-03-31', -1)).toBe('2024-02-29');
  });

  it('knows a real day and the quick days', () => {
    expect(isDay('2026-12-10')).toBe(true);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('12/10/2026')).toBe(false);
    expect(quickDays(TODAY).map((q) => q.day)).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-14',
    ]);
  });
});
