// @vitest-environment happy-dom
import type { DateValue } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createDateEditor } from './date-editor.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(value: DateValue | undefined) {
  const picks: (DateValue | null)[] = [];
  const editor = createDateEditor({
    name: 'When',
    value,
    pick: (next) => picks.push(next),
  });
  document.body.append(editor.element);
  const toggle = (name: string) =>
    [...editor.element.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === name,
    )!;
  const time = (end: 'Start' | 'End') =>
    editor.element.querySelector<HTMLInputElement>(
      `input[aria-label="${end} time"]`,
    );
  return { editor, picks, toggle, time };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the date editor', () => {
  it('offers only a day until there is one', () => {
    const t = setup(undefined);
    expect(t.editor.element.getAttribute('aria-label')).toBe('When');
    expect(t.toggle('End date')).toBeUndefined();
    expect(t.toggle('Clear')).toBeUndefined();
  });

  it('turns a day into a range and adds times, keeping the focus on the toggle', async () => {
    const t = setup({ start: '2026-12-11' });
    t.toggle('End date').focus();
    t.toggle('End date').click();
    await settle();
    expect(t.picks.at(-1)).toEqual({ start: '2026-12-11', end: '2026-12-11' });
    expect(t.toggle('End date').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(t.toggle('End date'));

    t.toggle('Include time').click();
    await settle();
    expect(t.picks.at(-1)).toEqual({
      start: '2026-12-11T09:00',
      end: '2026-12-11T09:00',
    });
    expect(t.time('Start')?.value).toBe('09:00');
    expect(t.time('End')?.value).toBe('09:00');
  });

  it('reads a typed time, says why words are not one, and keeps an end after the start', async () => {
    const t = setup({ start: '2026-12-11T09:00', end: '2026-12-11T10:00' });
    const start = t.time('Start')!;
    const problem = t.editor.element.querySelector('.property-problem')!;
    start.value = 'soon';
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(problem.textContent).toBe('Give a time like 14:30 or 2pm.');
    expect(t.picks).toEqual([]);

    start.value = '2pm';
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(problem.textContent).toBe('');
    expect(t.picks.at(-1)).toEqual({
      start: '2026-12-11T14:00',
      end: '2026-12-11T14:00',
    });
  });

  it('clears the date', async () => {
    const t = setup({ start: '2026-12-11' });
    t.toggle('Clear').click();
    await settle();
    expect(t.picks).toEqual([null]);
    expect(t.toggle('Clear')).toBeUndefined();
  });
});
