// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DateCalendar, itemsByDay } from './calendar.ts';
import type { DatedItem, DateViewHooks } from './dated-item.ts';
import { ItemDrag } from './item-drag.ts';

/* Items on a month or week (#910), with days on a 2026 calendar. */

const item = (id: string, start: string, end = start): DatedItem => ({
  id,
  title: id,
  icon: '',
  start,
  end,
});

afterEach(() => {
  document.body.replaceChildren();
});

function drawn(items: DatedItem[]) {
  const hooks: DateViewHooks = {
    open: vi.fn(),
    key: vi.fn(() => false),
    move: vi.fn(),
    resize: vi.fn(),
    clear: vi.fn(),
  };
  const showWeek = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  const calendar = new DateCalendar({
    idPrefix: 'test-calendar',
    hooks,
    drag: new ItemDrag(root, () => {}),
    showWeek,
  });
  root.append(calendar.element);
  calendar.draw({
    items,
    range: 'month',
    anchor: '2026-12-12',
    look: { movable: true, today: '2026-12-12', hint: 'hint' },
  });
  const at = (key: string) =>
    calendar.element.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(key)}"]`,
    )!;
  const key = (target: Element, name: string, more: KeyboardEventInit = {}) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, ...more }),
    );
  return { calendar, hooks, showWeek, at, key };
}

describe('itemsByDay', () => {
  it('puts a range on each of its days shown, and leaves undated items out', () => {
    const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
    const byDay = itemsByDay(
      [
        item('a', '2026-11-28', '2026-12-02'),
        { ...item('b', ''), start: null, end: null },
      ],
      days,
    );
    expect(
      [...byDay].map(([day, list]) => [day, list.map((i) => i.id)]),
    ).toEqual([
      ['2026-12-01', ['a']],
      ['2026-12-02', ['a']],
      ['2026-12-03', []],
    ]);
  });
});

describe('DateCalendar', () => {
  it('folds a full day of a month into "+N more", which opens its week', () => {
    const t = drawn(['a', 'b', 'c', 'd'].map((id) => item(id, '2026-12-09')));
    const day = t.calendar.element.querySelector('[data-day="2026-12-09"]')!;
    expect(
      [...day.querySelectorAll('.db-date-title')].map((x) => x.textContent),
    ).toEqual(['a', 'b']);
    const more = day.querySelector<HTMLButtonElement>('.calendar-more')!;
    expect(more.textContent).toBe('+2 more');
    more.click();
    expect(t.showWeek).toHaveBeenCalledWith('2026-12-09', 'cal|2026-12-09|c');
  });

  it('goes item to item with the arrows, and moves one with Alt', () => {
    const t = drawn([
      item('a', '2026-12-09'),
      item('b', '2026-12-09'),
      item('c', '2026-12-11'),
    ]);
    t.at('cal|2026-12-09|a').focus();
    t.key(t.at('cal|2026-12-09|a'), 'ArrowDown');
    expect(document.activeElement).toBe(t.at('cal|2026-12-09|b'));
    t.key(t.at('cal|2026-12-09|b'), 'ArrowRight');
    expect(document.activeElement).toBe(t.at('cal|2026-12-11|c'));
    t.key(t.at('cal|2026-12-11|c'), 'ArrowUp', { altKey: true });
    expect(t.hooks.move).toHaveBeenCalledWith('c', '2026-12-04', true);
  });
});
