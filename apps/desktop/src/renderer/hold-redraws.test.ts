// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawnState, holdRedraws } from './hold-redraws.ts';
import { createPicker } from './picker/picker.ts';

afterEach(() => document.body.replaceChildren());

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('holdRedraws', () => {
  it('redraws once the user leaves a row', async () => {
    const rows = document.createElement('ul');
    const field = document.createElement('input');
    rows.append(field);
    document.body.append(rows);
    const redraw = vi.fn();
    holdRedraws(rows, redraw);
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await tick();
    expect(redraw).toHaveBeenCalledTimes(1);
  });

  it('ignores the focus leaving a row that a redraw took out', async () => {
    const rows = document.createElement('ul');
    const field = document.createElement('input');
    rows.append(field);
    document.body.append(rows);
    const redraw = vi.fn();
    holdRedraws(rows, redraw);
    // Chromium fires this while the redraw takes the focused row out.
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    rows.replaceChildren(document.createElement('input'));
    await tick();
    expect(redraw).not.toHaveBeenCalled();
  });

  it('holds while a picker in the rows has its menu open', () => {
    const rows = document.createElement('ul');
    const picker = createPicker({
      choices: [
        { value: 'a', text: 'A' },
        { value: 'b', text: 'B' },
      ],
    });
    rows.append(picker);
    document.body.append(rows);
    const held = holdRedraws(rows, vi.fn());
    picker.focus();
    expect(held()).toBe(false);
    picker.click();
    expect(held()).toBe(true);
    picker.close();
    expect(held()).toBe(false);
  });
});

describe('drawnState', () => {
  it('tells a change apart from the same state again', () => {
    const drawn = drawnState();
    expect(drawn.changed([{ id: 1 }])).toBe(true);
    expect(drawn.changed([{ id: 1 }])).toBe(false);
    expect(drawn.changed([{ id: 2 }])).toBe(true);
  });
});
