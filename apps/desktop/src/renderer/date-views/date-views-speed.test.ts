// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { typicalMs } from '../../../../../test-fixtures/timing.ts';
import { addDays } from '../tasks/task-calendar.ts';
import { DateCalendar } from './calendar.ts';
import type { DateViewHooks, PlacedItem } from './dated-item.ts';
import { ItemDrag } from './item-drag.ts';
import { DateTimeline } from './timeline.ts';
import { windowStart } from './timeline-scale.ts';

/*
 * 5,000 dated rows (#910): a month folds each day to a few items and the
 * timeline draws only the rows in sight, so drawing either stays quick
 * however many rows the database has.
 */

const ROWS = 5000;
const items: PlacedItem[] = Array.from({ length: ROWS }, (_, at) => {
  const start = addDays('2026-11-12', at % 60);
  return {
    id: `row-${at}`,
    title: `Row ${at}`,
    icon: '',
    start,
    end: at % 5 === 0 ? addDays(start, 3) : start,
  };
});
const look = { movable: true, today: '2026-12-12', hint: 'hint' };
const hooks = (): DateViewHooks => ({
  open: vi.fn(),
  key: vi.fn(() => false),
  move: vi.fn(),
  resize: vi.fn(),
  clear: vi.fn(),
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('date views at 5,000 rows', () => {
  it('draws a month and a week of them quickly, a month folding each day', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const calendar = new DateCalendar({
      idPrefix: 'speed',
      hooks: hooks(),
      drag: new ItemDrag(root, () => {}),
      showWeek: vi.fn(),
    });
    root.append(calendar.element);
    const draw = (range: 'month' | 'week') => () =>
      calendar.draw({ items, range, anchor: '2026-12-12', look });
    expect(typicalMs(draw('month'))).toBeLessThan(150);
    expect(
      calendar.element.querySelectorAll('.db-date-item').length,
    ).toBeLessThan(300);
    expect(typicalMs(draw('week'))).toBeLessThan(400);
  });

  it('draws a timeline of them quickly, only the rows in sight', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const timeline = new DateTimeline({
      hooks: hooks(),
      drag: new ItemDrag(root, () => {}),
      ended: () => {},
    });
    root.append(timeline.element);
    const draw = () =>
      timeline.draw({
        items: [...items],
        zoom: 'week',
        start: windowStart('2026-12-12', 'week'),
        anchor: '2026-12-12',
        look,
      });
    expect(typicalMs(draw)).toBeLessThan(150);
    expect(timeline.element.querySelectorAll('.db-tl-row').length).toBeLessThan(
      200,
    );
    timeline.dispose();
  });
});
