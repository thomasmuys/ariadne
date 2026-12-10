// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createTaskWordChips } from './task-word-chips.ts';

// Thursday 10 December 2026, 10:00 local time.
const NOW = new Date(2026, 11, 10, 10, 0);
const time = (hours: number, minutes: number) =>
  new Date(2026, 0, 1, hours, minutes).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });

function setup() {
  const input = document.createElement('input');
  const chips = createTaskWordChips({
    input,
    projects: () => [{ id: 'p-cave', name: 'Cave Game' }],
    now: () => NOW,
  });
  document.body.append(input, chips.element);
  const type = (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
  };
  const shown = () =>
    [...chips.element.querySelectorAll('button')].map((b) => b.textContent);
  return { input, chips, type, shown };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('task word chips', () => {
  it('shows a chip for each thing read, and hides when there is none', () => {
    const t = setup();
    expect(t.chips.element.hidden).toBe(true);
    t.type('Ship it tomorrow 14:00 #Cave Game !urgent');
    expect(t.chips.element.hidden).toBe(false);
    expect(t.shown()).toEqual([
      'Due tomorrow',
      `Remind ${time(14, 0)}`,
      'Cave Game',
      'Urgent priority',
    ]);
    const due = t.chips.element.querySelector('[data-kind="due"]')!;
    expect(due.getAttribute('aria-label')).toBe('Remove Due tomorrow');
    expect(due.getAttribute('title')).toBe('Keep “tomorrow” in the title');
    expect(
      t.chips.element
        .querySelector('[data-kind="project"]')!
        .getAttribute('aria-label'),
    ).toBe('Remove project Cave Game');
    t.type('Ship it');
    expect(t.chips.element.hidden).toBe(true);
  });

  it('names the reminder’s day when it is not the due date', () => {
    const t = setup();
    t.type('Call 9:30');
    expect(t.shown()).toEqual([`Remind Tomorrow, ${time(9, 30)}`]);
  });

  it('keeps a chip taken off while its words stay, and says it with the field', () => {
    const t = setup();
    expect(t.input.getAttribute('aria-describedby')).toBe(t.chips.element.id);
    t.type('Call tomorrow !high');
    t.chips.element
      .querySelector<HTMLButtonElement>('[data-kind="due"]')!
      .click();
    expect(t.shown()).toEqual(['High priority']);
    expect(t.chips.read().title).toBe('Call tomorrow');
    t.type('Call tomorrow !high now');
    expect(t.shown()).toEqual(['High priority']);
    // Other words for the date: read again.
    t.type('Call fri !high');
    expect(t.shown()).toEqual(['Due tomorrow', 'High priority']);
    t.chips.element
      .querySelector<HTMLButtonElement>('[data-kind="due"]')!
      .click();
    t.chips.reset();
    expect(t.shown()).toEqual(['Due tomorrow', 'High priority']);
  });
});
