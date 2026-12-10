// @vitest-environment happy-dom
import type { Calendar } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalendarApi, CalendarSource } from './calendar-source.ts';
import { createCalendarsDialog } from './calendars-dialog.ts';
import type { Picker } from '../picker/picker.ts';

afterEach(() => document.body.replaceChildren());

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: '2026-12-10T08:00:00.000Z',
  problem: null,
};

function setUp(call: CalendarApi['call'], first: Calendar = work) {
  let calendars: Calendar[] = [first];
  const source = {
    get calendars() {
      return calendars;
    },
    events: [],
    want: () => {},
    watch: () => {},
    pause: () => {},
    ready: true,
    failed: false,
    retry: () => {},
    setShown: () => {},
    merge(calendar: Calendar) {
      calendars = calendars.map((c) => (c.id === calendar.id ? calendar : c));
    },
    replace(list: readonly Calendar[]) {
      calendars = [...list];
    },
  } satisfies CalendarSource;
  const api = { call, onHostEvent: () => () => {} } as unknown as CalendarApi;
  const dialog = createCalendarsDialog(api, source);
  const opener = document.createElement('button');
  document.body.append(opener, dialog.element);
  dialog.open(opener);
  const name = () =>
    dialog.element.querySelector<HTMLInputElement>('.calendar-name')!;
  return { dialog, source, name };
}

describe('calendars dialog', () => {
  it('keeps its rows, and the focus, when a refresh brings nothing new', async () => {
    const t = setUp(vi.fn());
    const field = t.name();
    field.focus();
    t.dialog.render();
    // Leaving the field asks for a redraw too.
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await tick();
    await tick();
    expect(t.name()).toBe(field);
    expect(document.activeElement).toBe(field);
  });

  it('redraws a changed calendar once, and gives the focus back', async () => {
    const t = setUp(vi.fn());
    const field = t.name();
    field.focus();
    t.source.merge({ ...work, color: 'green' });
    t.dialog.render();
    const redrawn = t.name();
    expect(redrawn).not.toBe(field);
    expect(document.activeElement).toBe(redrawn);
    // The old field's focusout, as Chromium fires it, draws nothing more.
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await tick();
    await tick();
    expect(t.name()).toBe(redrawn);
  });

  it('puts the stored name back when the host refuses a rename', async () => {
    const call = vi.fn(async () => {
      throw new Error('The host is busy.');
    });
    const t = setUp(call);
    const field = t.name();
    field.focus();
    field.value = 'Office';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();
    await tick();
    await tick();
    expect(call).toHaveBeenCalledWith('calendars.update', {
      id: work.id,
      name: 'Office',
    });
    expect(t.name().value).toBe('Work');
    expect(
      t.dialog.element.querySelector('[role="alert"]')?.textContent,
    ).toContain('busy');
  });

  it('sends a refused rename once when the user pressed Enter', async () => {
    const call = vi.fn(async () => {
      throw new Error('The host is busy.');
    });
    const t = setUp(call);
    const field = t.name();
    field.focus();
    field.value = 'Office';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await tick();
    await tick();
    expect(t.name().value).toBe('Work');
    // Leaving the field now saves nothing more.
    field.blur();
    await tick();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('puts back an empty name and a refused colour', async () => {
    const call = vi.fn(async () => {
      throw new Error('The host is busy.');
    });
    const t = setUp(call);
    const field = t.name();
    field.focus();
    field.value = '  ';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.blur();
    expect(t.name().value).toBe('Work');
    expect(call).not.toHaveBeenCalled();

    const color = t.dialog.element.querySelector<Picker>('.calendar-color')!;
    color.value = 'green';
    color.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    await tick();
    expect(color.value).toBe('blue');
  });

  it('asks for the link of a calendar restored without one, and saves it', async () => {
    const restored = { ...work, site: '', hasLink: false };
    const call = vi.fn(async () => ({ ...work, name: 'Work' }));
    const t = setUp(call as unknown as CalendarApi['call'], restored);
    const sync = t.dialog.element.querySelector('.calendar-sync')!;
    expect(sync.textContent).toBe(
      'Backups leave calendar links out. Paste this one again to fetch new events.',
    );
    const link = t.dialog.element.querySelector<HTMLInputElement>(
      '.calendar-row .calendar-new-link',
    )!;
    expect(link.labels?.[0]?.textContent).toContain('Link of Work');
    // A refresh while the link is pasted keeps it.
    link.value = 'webcal://half';
    link.dispatchEvent(new Event('input', { bubbles: true }));
    t.source.merge({ ...restored, color: 'green' });
    t.dialog.render();
    expect(
      t.dialog.element.querySelector<HTMLInputElement>(
        '.calendar-relink .calendar-new-link',
      ),
    ).toBe(link);
    link.value = 'webcal://outlook.office365.com/owa/calendar/1/2/calendar.ics';
    link.form!.requestSubmit();
    await tick();
    await tick();
    expect(call).toHaveBeenCalledWith('calendars.update', {
      id: work.id,
      url: 'https://outlook.office365.com/owa/calendar/1/2/calendar.ics',
    });
    expect(t.source.calendars[0]?.hasLink).toBe(true);
    t.dialog.render();
    expect(
      t.dialog.element.querySelector('.calendar-row .calendar-new-link'),
    ).toBeNull();
  });
});
