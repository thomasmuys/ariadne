import type { Calendar } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { createCalendarSource } from './calendar-source.ts';
import { createCalendarsDialog, syncText } from './calendars-dialog.ts';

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
  mount(root, { api, onError, connected, attention }) {
    const summary = el('p', {
      className: 'settings-status',
      textContent: 'Loading calendars…',
    });
    const source = createCalendarSource({ api, onError, changed: draw });
    const dialog = createCalendarsDialog(api, source);
    const manage = button('Manage calendars', () => dialog.open(manage), {
      id: 'manage-calendars',
    });
    manage.setAttribute('aria-haspopup', 'dialog');
    const updates = el('div', { className: 'settings-fields' });
    updates.setAttribute('aria-live', 'polite');
    const rows = new Map<string, ReturnType<typeof updateRow>>();
    root.append(
      summary,
      updates,
      el('div', { className: 'settings-actions' }, manage),
    );
    // Outside the pane, so the pane's styles stay off it.
    document.body.append(dialog.element);

    function updateRow(id: string) {
      const text = el('p', { className: 'calendar-sync' });
      const retry = button(
        'Try again',
        () => {
          if (retry.hasAttribute('aria-disabled')) return;
          retry.setAttribute('aria-disabled', 'true');
          retry.textContent = 'Trying…';
          api
            .call('calendars.refresh', { id })
            .then(
              // Read the latest list in case another calendar changed meanwhile.
              () => source.retry(),
              onError,
            )
            .finally(() => {
              retry.removeAttribute('aria-disabled');
              retry.textContent = 'Try again';
            });
        },
        { className: 'small' },
      );
      const element = el('div', { className: 'calendar-update' }, text, retry);
      return { element, text, retry };
    }

    let reason: string | undefined;
    function draw(): void {
      const calendars = source.calendars;
      const next = updateWarning(calendars);
      if (next !== reason) {
        reason = next;
        attention(reason);
      }
      summary.hidden = calendars.length > 0 && !source.failed;
      summary.textContent = source.failed
        ? 'Could not load calendars. Reopen Calendars to try again.'
        : 'No calendars yet.';
      manage.textContent =
        calendars.length === 0 ? 'Add a calendar' : 'Manage calendars';
      updates.hidden = !calendars.length;
      for (const [id, row] of rows) {
        if (calendars.some((c) => c.id === id)) continue;
        if (row.element.contains(document.activeElement)) manage.focus();
        row.element.remove();
        rows.delete(id);
      }
      for (const calendar of calendars) {
        const { id, name, problem, hasLink } = calendar;
        let row = rows.get(id);
        if (!row) {
          row = updateRow(id);
          rows.set(id, row);
          updates.append(row.element);
        }
        const label = `${name} · ${syncText(calendar)}`;
        if (row.text.textContent !== label) row.text.textContent = label;
        row.text.toggleAttribute('data-problem', !!problem || !hasLink);
        const hide = !problem || !hasLink;
        if (hide && document.activeElement === row.retry) manage.focus();
        row.retry.hidden = hide;
        row.retry.setAttribute('aria-description', name);
      }
      dialog.render();
    }

    // Status follows failures even when Settings has never been opened.
    return {
      setConnected(online) {
        if (online) source.watch();
        else source.pause();
      },
      show() {
        if (!connected()) return;
        if (source.failed) source.retry();
        else source.watch();
      },
      hide: () => dialog.close(),
    };
  },
};

/** One Status entry for all feeds that have missed three updates in a row. */
function updateWarning(calendars: readonly Calendar[]): string | undefined {
  const failed = calendars.filter((c) => c.hasLink && (c.failures ?? 0) >= 3);
  if (!failed.length) return undefined;
  return `Could not update ${failed.map((c) => c.name).join(', ')}.`;
}
