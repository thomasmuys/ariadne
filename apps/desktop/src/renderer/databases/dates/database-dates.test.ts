// @vitest-environment happy-dom
import type { DatabaseViewSettings } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FIRST_VIEW,
  NEW,
  SERVED,
  setup,
  SOUP,
  STEW,
} from '../table/table-test-setup.ts';

/*
 * A database's rows on a calendar or timeline (#910), in a window. Soup is
 * served from Monday 14 to Wednesday 16 December 2026, Stew has no date;
 * today is Saturday 12 December.
 */

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 12, 12));
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

async function showing(change: Partial<DatabaseViewSettings>, dated = true) {
  const t = setup({ dated });
  await t.settle();
  t.views.changeElsewhere(FIRST_VIEW, change);
  await t.settle();
  const dates = t.section.querySelector<HTMLElement>('.db-dates')!;
  const at = (key: string) =>
    dates.querySelector<HTMLButtonElement>(
      `[data-focus-key="${CSS.escape(key)}"]`,
    );
  /** The titles on each day that has any, as `DD: titles`. */
  const days = () =>
    [...dates.querySelectorAll<HTMLElement>('.calendar-day')].flatMap((day) => {
      const titles = [...day.querySelectorAll('.db-date-title')].map(
        (t) => t.textContent,
      );
      return titles.length > 0
        ? [`${day.dataset.day?.slice(8)}: ${titles.join(', ')}`]
        : [];
    });
  const undated = () =>
    [...dates.querySelectorAll('.db-undated .db-date-title')].map(
      (t) => t.textContent,
    );
  const sets = () =>
    t.calls
      .filter((c) => c.method === 'databases.setValue')
      .map((c) => [c.params.rowId, c.params.propertyId, c.params.value]);
  const lastSettings = () =>
    t.calls.filter((c) => c.method === 'databases.updateView').at(-1)?.params
      .settings as DatabaseViewSettings | undefined;
  return { ...t, dates, at, days, undated, sets, lastSettings };
}

describe('database calendar', () => {
  it('shows each row on every day it covers, and the undated beside', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    expect(t.section.querySelector('.db-grid')?.hasAttribute('hidden')).toBe(
      true,
    );
    expect(t.dates.querySelector('.calendar-title')?.textContent).toMatch(
      /December 2026/,
    );
    expect(t.days()).toEqual(['14: Soup', '15: Soup', '16: Soup']);
    expect(t.undated()).toEqual(['Stew']);
    expect(
      t.dates.querySelector('h3[id^="db-undated-title"]')?.textContent,
    ).toBe('No date (1)');
    expect(t.errors).toEqual([]);
  });

  it('moves a row by a day with Alt and an arrow, following it, with Undo', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    const soup = t.at(`cal|2026-12-14|${SOUP}`)!;
    soup.focus();
    t.key(soup, 'ArrowRight', { altKey: true });
    expect(t.sets()).toEqual([
      [SOUP, SERVED, { start: '2026-12-15', end: '2026-12-17' }],
    ]);
    await t.settle();
    expect(t.days()).toEqual(['15: Soup', '16: Soup', '17: Soup']);
    expect(document.activeElement).toBe(t.at(`cal|2026-12-15|${SOUP}`));
    const notice = t.notices.at(-1);
    expect(notice?.text).toMatch(/^Moved “Soup” to .*15.* to .*17.*\.$/);
    notice?.action?.run();
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-14', end: '2026-12-16' },
    ]);
  });

  it('follows a row moved past the days shown', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    t.at(`cal|2026-12-14|${SOUP}`)!.focus();
    // A week later each time: 21, 28, then 4 January, past the month's grid.
    for (const day of ['14', '21', '28']) {
      t.key(t.at(`cal|2026-12-${day}|${SOUP}`)!, 'ArrowDown', { altKey: true });
      await t.settle();
    }
    expect(t.dates.querySelector('.calendar-title')?.textContent).toMatch(
      /January 2027/,
    );
    expect(document.activeElement).toBe(t.at(`cal|2027-01-04|${SOUP}`));
  });

  it('gives an undated row a day from its date field', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    const field = t.dates.querySelector<HTMLButtonElement & { value: string }>(
      '.db-undated .date-picker',
    )!;
    field.value = '2026-12-18';
    field.dispatchEvent(new Event('change'));
    expect(t.sets()).toEqual([[STEW, SERVED, { start: '2026-12-18' }]]);
    await t.settle();
    expect(t.days()).toContain('18: Stew');
    expect(t.undated()).toEqual([]);
  });

  it('turns the month and switches to a week, kept in the view', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    t.at('calendar:next')!.click();
    await t.settle();
    expect(t.dates.querySelector('.calendar-title')?.textContent).toMatch(
      /January 2027/,
    );
    expect(t.days()).toEqual([]);
    t.at('calendar:week')!.click();
    expect(t.lastSettings()?.calendarRange).toBe('week');
    await t.settle();
    // Today's week, then the next, from Ctrl+K.
    t.shell.commands.run('database.datesToday');
    await t.settle();
    expect(t.days()).toEqual([]);
    t.shell.commands.run('database.datesNext');
    await t.settle();
    expect(t.days()).toEqual(['14: Soup', '15: Soup', '16: Soup']);
  });

  it('opens, peeks and moves from Ctrl+K, and takes the date off from the menu', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    t.at(`cal|2026-12-15|${SOUP}`)!.focus();
    t.shell.commands.run('database.rowWeekEarlier');
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-07', end: '2026-12-09' },
    ]);
    await t.settle();
    t.shell.commands.run('database.datedMenu');
    const menu = document.querySelectorAll('.db-card-menu');
    const items = [
      ...menu[menu.length - 1]!.querySelectorAll('[role="menuitem"]'),
    ];
    expect(items.map((item) => item.textContent)).toEqual([
      'Open as page',
      'Open beside the view',
      'Remove the date',
      'Delete',
    ]);
    (items[2] as HTMLElement).click();
    expect(t.sets().at(-1)).toEqual([SOUP, SERVED, null]);
    await t.settle();
    expect(t.undated()).toEqual(['Soup', 'Stew']);
  });

  it('adds a row on a day from its +', async () => {
    const t = await showing({ layout: 'calendar', dateBy: SERVED });
    t.dates
      .querySelector<HTMLButtonElement>(
        '.calendar-day[data-day="2026-12-18"] .db-day-add',
      )!
      .click();
    await t.settle();
    expect(t.sets()).toEqual([[NEW, SERVED, { start: '2026-12-18' }]]);
  });

  it('asks for a date property when the database has none', async () => {
    const t = await showing({ layout: 'calendar' }, false);
    expect(t.dates.querySelector('.db-cards-empty')?.textContent).toBe(
      'Add a Date property to place rows by their dates.',
    );
    expect(
      t.dates.querySelector('.db-dates-body')?.hasAttribute('hidden'),
    ).toBe(true);
  });
});

describe('database timeline', () => {
  const bar = (t: Awaited<ReturnType<typeof showing>>, id: string) =>
    t.dates.querySelector<HTMLElement>(
      `.db-tl-row[data-id="${id}"] .db-tl-bar`,
    )!;

  it('draws a bar from the first day to the last, zoomed to days', async () => {
    const t = await showing({
      layout: 'timeline',
      timelineZoom: 'day',
      dateBy: SERVED,
    });
    // The days start on Monday 30 November, 40 pixels each.
    const soup = bar(t, SOUP);
    expect(soup.style.left).toBe('560px');
    expect(soup.style.width).toBe('120px');
    expect(
      [...t.dates.querySelectorAll('.db-tl-row')].map((r) =>
        r.getAttribute('data-id'),
      ),
    ).toEqual([SOUP]);
    expect(t.undated()).toEqual(['Stew']);
  });

  it('moves a row, and its end, by a day from the keyboard', async () => {
    const t = await showing({ layout: 'timeline', dateBy: SERVED });
    const name = t.at(`tl|${SOUP}`)!;
    name.focus();
    t.key(name, 'ArrowLeft', { altKey: true });
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-13', end: '2026-12-15' },
    ]);
    await t.settle();
    expect(document.activeElement).toBe(t.at(`tl|${SOUP}`));
    t.key(t.at(`tl|${SOUP}`)!, 'ArrowRight', { altKey: true, shiftKey: true });
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-13', end: '2026-12-16' },
    ]);
    expect(t.notices.at(-1)?.text).toMatch(/^“Soup” now ends .*16.*\.$/);
  });

  it('moves a bar by dragging it, and its end by dragging that', async () => {
    const t = await showing({
      layout: 'timeline',
      timelineZoom: 'day',
      dateBy: SERVED,
    });
    const press = (target: Element, x: number) =>
      target.dispatchEvent(
        new PointerEvent('pointerdown', {
          button: 0,
          clientX: x,
          bubbles: true,
        }),
      );
    const move = (x: number, type = 'pointermove') =>
      t.dates
        .querySelector('.db-timeline')!
        .dispatchEvent(new PointerEvent(type, { clientX: x, bubbles: true }));
    press(bar(t, SOUP), 100);
    move(181);
    move(181, 'pointerup');
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-16', end: '2026-12-18' },
    ]);
    await t.settle();
    press(bar(t, SOUP).querySelector('[data-edge="end"]')!, 300);
    move(260);
    move(260, 'pointerup');
    expect(t.sets().at(-1)).toEqual([
      SOUP,
      SERVED,
      { start: '2026-12-16', end: '2026-12-17' },
    ]);
  });

  it('opens a row on a press that never moved', async () => {
    const t = await showing({ layout: 'timeline', dateBy: SERVED });
    bar(t, SOUP).dispatchEvent(
      new PointerEvent('pointerdown', {
        button: 0,
        clientX: 50,
        bubbles: true,
      }),
    );
    t.dates
      .querySelector('.db-timeline')!
      .dispatchEvent(
        new PointerEvent('pointerup', { clientX: 51, bubbles: true }),
      );
    expect(t.opened).toContain(SOUP);
    expect(t.sets()).toEqual([]);
  });

  it('keeps the zoom in the view', async () => {
    const t = await showing({ layout: 'timeline', dateBy: SERVED });
    t.at('timeline:month')!.click();
    expect(t.lastSettings()?.timelineZoom).toBe('month');
  });
});
