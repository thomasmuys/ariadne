import {
  CalendarName,
  LABEL_COLORS,
  type Calendar,
  type LabelColor,
} from '@ariadne/contracts';
import { deleteButton } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { drawnState, holdRedraws } from '../hold-redraws.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { nameInput } from '../name-input.ts';
import { labelled } from '../picker/choices.ts';
import { createPicker } from '../picker/picker.ts';
import { COLOR_LABELS } from '../tasks/task-fields.ts';
import type { CalendarApi, CalendarSource } from './calendar-source.ts';
import { linkForm } from './link-form.ts';

export interface CalendarsDialog {
  readonly element: HTMLElement;
  /** Opens the dialog; `opener` gets the focus back when it closes. */
  open(opener: HTMLElement): void;
  /** Draws the calendars again after they changed, unless the user is in one. */
  render(): void;
  /** Closes the dialog, if open. */
  close(): void;
}

interface DialogScope {
  api: CalendarApi;
  source: CalendarSource;
  /** Says what happened, or what went wrong, in the dialog. */
  tell(text: string, problem?: boolean): void;
}

/** Last successful fetch and any problem since then. */
export function syncText(calendar: Calendar): string {
  if (!calendar.hasLink)
    return 'Backups leave calendar links out. Paste this one again to fetch new events.';
  if (!calendar.syncedAt)
    return calendar.problem
      ? 'Not updated yet. ' + calendar.problem
      : 'Not fetched yet.';
  const at = new Date(calendar.syncedAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return calendar.problem
    ? `Last updated ${at}. ${calendar.problem}`
    : `Updated ${at}.`;
}

/** Dialogs made so far, for each one's own title id. */
let dialogs = 0;

/**
 * The calendars the user subscribes to: a form to add one by its link, and
 * each one's name, colour, last fetch and a Remove button, and a field for
 * its link when a restore left it without one. A modal dialog
 * over the task view or Settings.
 */
export function createCalendarsDialog(
  api: CalendarApi,
  source: CalendarSource,
): CalendarsDialog {
  const title = el('h2', {
    className: 'dialog-title',
    // Settings and the task calendar each have one.
    id: `calendars-title-${++dialogs}`,
    textContent: 'Calendars',
    tabIndex: -1,
  });
  const intro = el('p', {
    className: 'calendars-intro',
    textContent:
      'Paste the ICS link of a calendar to see its events beside your tasks. Outlook, Google and iCloud each offer one in their calendar sharing settings. Ariadne fetches it every 30 minutes and keeps the events for offline use.',
  });
  const rows = el('ul', { className: 'calendar-list' });
  const problem = el('p', { className: 'calendars-problem' });
  problem.setAttribute('role', 'alert');
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  const scope: DialogScope = {
    api,
    source,
    tell(text, isProblem = false) {
      problem.textContent = isProblem ? text : '';
      status.textContent = isProblem ? '' : text;
    },
  };
  const refresh = refreshButton(scope);
  const element = modalDialog(
    title.id,
    el(
      'section',
      { className: 'calendars-main' },
      title,
      intro,
      addForm(scope),
      rows,
      problem,
      el(
        'div',
        { className: 'dialog-actions' },
        refresh,
        button('Done', () => close()),
      ),
    ),
    status,
  );
  element.classList.add('calendars-backdrop');
  element.firstElementChild?.classList.add('calendars-dialog');
  let opener: HTMLElement | undefined;

  const busy = holdRedraws(rows, () => draw());
  /** What the rows show now: a redraw with nothing new keeps them. */
  const drawn = drawnState();

  function draw(force = false): void {
    if (element.hidden || (!force && busy())) return;
    const changed = drawn.changed(source.calendars);
    if (!force && !changed) return;
    const focused = document.activeElement as HTMLElement | null;
    const key = rows.contains(focused) ? focused?.dataset.focusKey : undefined;
    rows.replaceChildren(...source.calendars.map((c) => calendarRow(scope, c)));
    refresh.hidden = source.calendars.length === 0;
    if (key) {
      rows
        .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
        ?.focus();
    }
    // A removed calendar took the focus with it.
    if (!element.contains(document.activeElement)) title.focus();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    opener?.focus();
  }

  // A click beside the dialog or Escape closes it.
  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element,
    open(from) {
      opener = from;
      scope.tell('');
      element.hidden = false;
      setOthersInert(element, true);
      draw(true);
      title.focus();
    },
    render: () => draw(),
    close,
  };
}

/** The form that subscribes to a calendar by its link. */
function addForm({ api, source, tell }: DialogScope): HTMLFormElement {
  return linkForm({
    className: 'calendar-new',
    label: 'Calendar link',
    action: 'Add',
    busy: 'Adding…',
    tell,
    send: (url) => api.call('calendars.add', { url }),
    sent(calendar) {
      source.merge(calendar);
      if (calendar.problem) tell(`${calendar.name}: ${calendar.problem}`, true);
      else tell(`${calendar.name} added.`);
    },
  }).form;
}

/**
 * The field that gives a calendar restored from a backup its link again:
 * backups leave links out, since each one reads the calendar.
 */
function relinkForm(
  { api, source, tell }: DialogScope,
  calendar: Calendar,
): HTMLFormElement {
  const { form, link } = linkForm({
    className: 'calendar-new calendar-relink',
    label: `Link of ${calendar.name}`,
    action: 'Save',
    busy: 'Saving…',
    tell,
    send: (url) => api.call('calendars.update', { id: calendar.id, url }),
    sent(updated) {
      source.merge(updated);
      if (updated.problem) tell(`${updated.name}: ${updated.problem}`, true);
      else tell(`${updated.name} updated.`);
    },
  });
  link.dataset.focusKey = `calendar:${calendar.id}:link`;
  return form;
}

/** Fetches every calendar now. */
function refreshButton({ api, source, tell }: DialogScope): HTMLButtonElement {
  let running = false;
  const element = button('Refresh now', () => {
    if (running) return;
    running = true;
    element.setAttribute('aria-disabled', 'true');
    element.textContent = 'Refreshing…';
    api
      .call('calendars.refresh')
      .then(
        (calendars) => {
          source.replace(calendars);
          tell('Calendars refreshed.');
        },
        (error: unknown) => tell(errorText(error), true),
      )
      .finally(() => {
        running = false;
        element.removeAttribute('aria-disabled');
        element.textContent = 'Refresh now';
      });
  });
  return element;
}

/** One calendar: its colour, name, site and last fetch, and Remove. */
function calendarRow(scope: DialogScope, calendar: Calendar): HTMLLIElement {
  const { api, source, tell } = scope;
  // A refused change leaves the stored calendar, so nothing redraws the row:
  // put its values back here. Redrawing over the focused name would save the
  // refused name again as the old field goes.
  const putBack = () => {
    if (name.dataset.typed !== 'true') name.value = calendar.name;
    color.value = calendar.color;
  };
  const update = (change: { name?: string; color?: LabelColor }) =>
    api.call('calendars.update', { id: calendar.id, ...change }).then(
      (updated) => {
        source.merge(updated);
        tell(`${updated.name} saved.`);
      },
      (error: unknown) => {
        tell(errorText(error), true);
        putBack();
      },
    );
  const name = nameInput(
    calendar.name,
    `Name of ${calendar.name}`,
    (typed) => {
      const parsed = CalendarName.safeParse(typed);
      const stored = source.calendars.find((c) => c.id === calendar.id);
      // Saved already: this field goes as the row is redrawn.
      if (parsed.success && parsed.data === stored?.name) return;
      if (parsed.success) void update({ name: parsed.data });
      else {
        tell(parsed.error.issues[0]?.message ?? 'Give it a name.', true);
        putBack();
      }
    },
    80,
  );
  name.className = 'calendar-name';
  name.dataset.focusKey = `calendar:${calendar.id}:name`;
  const color = createPicker({
    className: 'field calendar-color',
    choices: labelled(LABEL_COLORS, COLOR_LABELS),
    value: calendar.color,
  });
  color.dataset.focusKey = `calendar:${calendar.id}:color`;
  color.setAttribute('aria-label', `Colour of ${calendar.name}`);
  color.addEventListener('change', () => {
    void update({ color: color.value as LabelColor });
  });
  const remove = deleteButton(
    calendar.name,
    () => {
      api.call('calendars.remove', { id: calendar.id }).then(
        () => {
          source.replace(source.calendars.filter((c) => c.id !== calendar.id));
          tell(`${calendar.name} removed.`);
        },
        (error: unknown) => tell(errorText(error), true),
      );
    },
    'Remove',
  );
  remove.dataset.focusKey = `calendar:${calendar.id}:remove`;
  const sync = el('p', {
    className: 'calendar-sync',
    textContent: [calendar.site, syncText(calendar)]
      .filter(Boolean)
      .join(' · '),
  });
  if (calendar.problem || !calendar.hasLink) sync.dataset.problem = '';
  const row = el(
    'li',
    { className: 'calendar-row' },
    el('div', { className: 'calendar-row-head' }, color, name, remove),
    sync,
  );
  if (!calendar.hasLink) row.append(relinkForm(scope, calendar));
  row.dataset.color = calendar.color;
  return row;
}
