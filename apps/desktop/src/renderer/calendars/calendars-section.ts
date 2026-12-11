import type { Calendar } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { createCalendarSource } from './calendar-source.ts';
import { createCalendarsDialog } from './calendars-dialog.ts';

/** The line that names the calendars the user subscribes to. */
export function calendarsSummary(calendars: readonly Calendar[]): string {
  if (calendars.length === 0) return 'No calendars yet.';
  const names = calendars.map((calendar) => calendar.name).join(', ');
  return calendars.length === 1
    ? `1 calendar: ${names}.`
    : `${calendars.length} calendars: ${names}.`;
}

/**
 * Settings > Calendars: the calendars the user subscribes to, and the same
 * dialog the task calendar opens to add and remove them.
 */
export const calendarsSection: SettingsSection = {
  id: 'calendars',
  label: 'Calendars',
  group: 'Apps',
  description:
    'Events from your Outlook, Google or iCloud calendars show beside your tasks on the task calendar.',
  keywords: ['ics', 'outlook', 'google', 'icloud', 'events'],
  settings: [
    {
      label: 'Manage calendars',
      help: 'Add, rename or remove Outlook, Google or iCloud calendars.',
      keywords: ['subscribe', 'add a calendar', 'ics'],
      anchor: 'manage-calendars',
    },
  ],
  mount(root, { api, onError, connected }) {
    const summary = el('p', { className: 'settings-status' });
    const source = createCalendarSource({ api, onError, changed: draw });
    const dialog = createCalendarsDialog(api, source);
    const manage = button('Manage calendars', () => dialog.open(manage), {
      id: 'manage-calendars',
    });
    manage.setAttribute('aria-haspopup', 'dialog');
    root.append(summary, el('div', { className: 'settings-actions' }, manage));
    // Outside the pane, so the pane's styles stay off it.
    document.body.append(dialog.element);

    function draw(): void {
      summary.textContent = calendarsSummary(source.calendars);
      manage.textContent =
        source.calendars.length === 0 ? 'Add a calendar' : 'Manage calendars';
      dialog.render();
    }

    return {
      show() {
        if (connected()) source.watch();
      },
      hide() {
        dialog.close();
        source.pause();
      },
    };
  },
};
