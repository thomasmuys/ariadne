// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { readClock } from './parts/read-clock.ts';
import { clockText, createTimeField } from './time-field.ts';

describe('reading a typed time', () => {
  it('reads times as people type them', () => {
    const cases: [string, string][] = [
      ['9', '09:00'],
      ['14', '14:00'],
      ['930', '09:30'],
      ['0930', '09:30'],
      ['1430', '14:30'],
      ['14:30', '14:30'],
      ['14.30', '14:30'],
      ['14h30', '14:30'],
      ['2pm', '14:00'],
      ['2:30 PM', '14:30'],
      ['12am', '00:00'],
      ['9 a.m.', '09:00'],
      [' 7:05 ', '07:05'],
    ];
    for (const [typed, time] of cases)
      expect(readClock(typed), typed).toBe(time);
  });

  it('reads nothing from words that are no time', () => {
    for (const typed of ['', 'soon', '25:00', '9:75', '13pm', '12345', '9:5'])
      expect(readClock(typed), typed).toBeUndefined();
    expect(readClock('1'.repeat(10_000))).toBeUndefined();
  });

  it('reads back what it writes', () => {
    for (const time of ['00:00', '09:05', '12:00', '23:59'])
      expect(readClock(clockText(time))).toBe(time);
  });

  it('writes HH:MM where the locale writes a time it cannot read', () => {
    for (const locale of ['ko', 'ar-EG', 'en-GB', 'en-US']) {
      const clock = new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
      });
      expect(readClock(clockText('21:30', clock)), locale).toBe('21:30');
    }
  });
});

describe('the time field', () => {
  const type = (field: HTMLInputElement, text: string) => {
    // Typing sets the text itself, which the field's own setter would tidy.
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, text);
    field.dispatchEvent(new Event('input'));
  };

  it('reads like a time input: HH:MM, or empty', () => {
    const field = createTimeField({ value: '14:30', label: 'From' });
    expect(field.value).toBe('14:30');
    expect(field.type).toBe('text');
    expect(field.getAttribute('aria-label')).toBe('From');
    field.value = '';
    expect(field.value).toBe('');
    field.value = 'not a time';
    expect(field.value).toBe('');
  });

  it('is invalid while it holds words that are no time, and says why', () => {
    const field = createTimeField();
    type(field, 'later');
    expect(field.value).toBe('');
    expect(field.validationMessage).toBe('Type a time, such as 9:30 or 14:00.');
    type(field, '930');
    expect(field.validity.valid).toBe(true);
    expect(field.value).toBe('09:30');
  });

  it('says why after itself once left, and stops once fixed', () => {
    const field = createTimeField();
    const box = document.createElement('div');
    box.append(field);
    type(field, 'later');
    expect(field.hasAttribute('aria-invalid')).toBe(false);
    field.dispatchEvent(new Event('change'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(box.querySelector('.field-problem')?.textContent).toBe(
      'Type a time, such as 9:30 or 14:00.',
    );
    type(field, '9:3');
    expect(box.querySelector('.field-problem')?.textContent).toBe(
      'Type a time, such as 9:30 or 14:00.',
    );
    type(field, '9:30');
    expect(field.hasAttribute('aria-invalid')).toBe(false);
    expect(box.querySelector('.field-problem')).toBeNull();
  });

  it('reports a message set from outside after itself, not in a bubble', () => {
    const field = createTimeField({ value: '09:00' });
    const box = document.createElement('div');
    box.append(field);
    field.setCustomValidity('Pick a time from now on.');
    expect(field.reportValidity()).toBe(false);
    expect(box.querySelector('.field-problem')?.textContent).toBe(
      'Pick a time from now on.',
    );
    field.check();
    expect(field.reportValidity()).toBe(true);
    expect(box.querySelector('.field-problem')).toBeNull();
  });

  it('says why after itself when a form checks it, not in a bubble', () => {
    const field = createTimeField({ required: true });
    const form = document.createElement('form');
    form.append(field);
    const bubble = vi.fn();
    field.addEventListener('invalid', (event) =>
      bubble(event.defaultPrevented),
    );
    expect(field.checkValidity()).toBe(false);
    expect(bubble).toHaveBeenCalledWith(true);
    expect(form.querySelector('.field-problem')?.textContent).toBe(
      'Type a time, such as 9:30 or 14:00.',
    );
  });

  it('writes a typed time back as the locale shows it once left', () => {
    const field = createTimeField();
    type(field, '1430');
    field.dispatchEvent(new Event('change'));
    expect(
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.get!.call(field),
    ).toBe(clockText('14:30'));
  });

  it('needs a time when required', () => {
    const field = createTimeField({ required: true });
    expect(field.validity.valueMissing).toBe(true);
  });

  it('moves by a quarter of an hour on Up and Down, and an hour with Shift', () => {
    const field = createTimeField({ value: '09:10' });
    const changes: string[] = [];
    field.addEventListener('change', () => changes.push(field.value));
    const press = (key: string, shiftKey = false) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey }));
    press('ArrowUp');
    press('ArrowUp');
    press('ArrowDown', true);
    press('ArrowDown');
    expect(changes).toEqual(['09:15', '09:30', '09:00', '08:45']);
    field.value = '23:50';
    press('ArrowUp');
    expect(field.value).toBe('00:00');
  });
});
