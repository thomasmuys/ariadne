import type {
  Calendar,
  CalendarEvent,
  CalendarEventDetails,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { button, el } from '../dom.ts';
import { latestAnswer } from '../latest-answer.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { callName, eventFacts } from './event-facts.ts';
import { updateLinkedText } from './linked-text.ts';

/** What the details need of the host and the computer. */
export type EventApi = Pick<
  AriadneBridge,
  'call' | 'openExternal' | 'openWebLink'
>;

/** Names one occurrence of an event. */
export interface EventRef {
  calendarId: string;
  id: string;
}

/** An event with the calendar it comes from. */
export interface ShownEvent {
  event: CalendarEvent;
  calendar: Calendar;
}

export interface EventDetailsOptions {
  api: EventApi;
  /** The event as the view holds it now, or undefined once a fetch dropped it. */
  find(ref: EventRef): ShownEvent | undefined;
  openPage(id: string): void;
  onError(error: unknown): void;
}

/** An event's details in a dialog: when, where, who, its description and call. */
export interface EventDetails {
  /** The dialog, hidden; the view puts it in its own element. */
  readonly element: HTMLElement;
  /** Opens an event's details; `opener` gets focus back when they close. */
  open(ref: EventRef, opener: HTMLElement): void;
  /** Opens the details of an event button (`eventButton`) pressed in `area`. */
  follow(area: HTMLElement): void;
  /** Draws again after the view's events changed. */
  render(): void;
  /** Closes the dialog, if open, and drops answers on their way. */
  close(): void;
}

/** Each dialog's own title id. */
let dialogs = 0;

/**
 * A button that opens an event's details, holding what a view shows of the
 * event. `follow` on an element around it makes a press open them.
 */
export function eventButton(
  event: CalendarEvent,
  className: string,
  ...children: (Node | string)[]
): HTMLButtonElement {
  const open = el(
    'button',
    { type: 'button', className: `event-open ${className}` },
    ...children,
  );
  open.dataset.eventCalendar = event.calendarId;
  open.dataset.eventId = event.id;
  open.dataset.focusKey = `event:${event.calendarId}/${event.id}`;
  open.setAttribute('aria-haspopup', 'dialog');
  return open;
}

/** Opens an event's call in the default browser, which hands it to its app. */
export function joinCall(
  api: Pick<AriadneBridge, 'openExternal'>,
  event: CalendarEvent,
  onError: (error: unknown) => void,
): void {
  if (event.callUrl) api.openExternal(event.callUrl).catch(onError);
}

/** The dialog's parts that each draw changes. */
interface Parts {
  element: HTMLElement;
  title: HTMLElement;
  calendar: HTMLElement;
  gone: HTMLElement;
  facts: HTMLElement;
  description: HTMLElement;
  join: HTMLButtonElement;
  note: HTMLButtonElement;
}

/** The dialog's elements, its buttons calling `actions`. */
function dialogParts(actions: {
  join(): void;
  note(): void;
  close(): void;
}): Parts {
  const titleId = `event-details-title-${++dialogs}`;
  const title = el('h2', { className: 'dialog-title', id: titleId });
  title.tabIndex = -1;
  const calendar = el('p', { className: 'event-details-calendar' });
  const facts = el('dl', { className: 'event-details-facts' });
  const description = el('div', { className: 'event-details-description' });
  const gone = el('p', {
    className: 'event-details-gone',
    textContent:
      'This event is no longer on your calendars. It may have been moved or cancelled.',
  });
  gone.setAttribute('role', 'status');
  const join = button('Join', () => actions.join(), { className: 'primary' });
  const note = button('Meeting note', () => actions.note());
  const close = button('Close', () => actions.close());
  const element = modalDialog(
    titleId,
    title,
    calendar,
    gone,
    facts,
    description,
    el('div', { className: 'dialog-actions' }, close, note, join),
  );
  element.classList.add('event-details-backdrop');
  element.firstElementChild?.classList.add('event-details');
  return { element, title, calendar, gone, facts, description, join, note };
}

/**
 * A modal dialog with an event's time, place, calendar, organiser and
 * attendees, and its description (asked for when it opens, with its links
 * opening like any other). **Join** opens its call and **Meeting note**
 * makes or opens its note. It follows the view's events while open, and
 * says so when a fetch drops the event.
 */
export function createEventDetails(options: EventDetailsOptions): EventDetails {
  return new EventDialog(options);
}

class EventDialog implements EventDetails {
  readonly #options: EventDetailsOptions;
  readonly #parts: Parts;
  #ref: EventRef | undefined;
  /** The event as last found, kept to show once a fetch drops it. */
  #last: ShownEvent | undefined;
  #details: CalendarEventDetails | undefined;
  #missing = false;
  readonly #guard;
  readonly #facts;
  #loading = false;
  #failed = false;
  #makingNote = false;
  #opener: HTMLElement | undefined;
  /** Where the opener was pressed, to find it again once redrawn. */
  #area: ParentNode = document;
  /** The description or placeholder currently on screen. */
  #drawn: string | undefined;
  readonly #loads = latestAnswer(() => this.#isOpen());
  readonly #notes = latestAnswer(() => this.#isOpen());

  constructor(options: EventDetailsOptions) {
    this.#options = options;
    this.#parts = dialogParts({
      join: () => this.#joinNow(),
      note: () => void this.#openNote(),
      close: () => this.#hide(),
    });
    const { element } = this.#parts;
    this.#guard = holdWhilePressed(element, () => this.#draw());
    this.#facts = eventFacts(this.#parts.facts, (url) => this.#openLink(url));
    // A click beside the dialog or Escape closes it.
    element.addEventListener('click', (event) => {
      if (event.target === element) this.#hide();
    });
    element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.#hide();
    });
  }

  get element(): HTMLElement {
    return this.#parts.element;
  }

  open(ref: EventRef, opener: HTMLElement): void {
    const shown = this.#options.find(ref);
    if (!shown) return;
    this.#ref = ref;
    this.#last = shown;
    this.#details = undefined;
    this.#missing = false;
    this.#makingNote = false;
    this.#drawn = undefined;
    this.#opener = opener;
    this.#area = document;
    this.element.hidden = false;
    setOthersInert(this.element, true);
    void this.#load();
    const { join, title } = this.#parts;
    (join.hidden ? title : join).focus();
  }

  follow(area: HTMLElement): void {
    area.addEventListener('click', (event) => {
      const pressed = (event.target as Element | null)?.closest<HTMLElement>(
        '.event-open',
      );
      const { eventCalendar, eventId } = pressed?.dataset ?? {};
      if (!pressed || !eventCalendar || !eventId) return;
      this.open({ calendarId: eventCalendar, id: eventId }, pressed);
      this.#area = area;
    });
  }

  render(): void {
    if (!this.#ref || !this.#isOpen()) return;
    const found = this.#options.find(this.#ref);
    if (!found) {
      this.#loads.drop();
      this.#loading = false;
      this.#failed = false;
      this.#missing = true;
    } else {
      // The source replaces events on each host read. Even an identical
      // summary can have a new description or organiser.
      const refreshed = found.event !== this.#last?.event;
      this.#last = found;
      if (refreshed) {
        this.#missing = false;
        void this.#load();
        return;
      }
    }
    this.#draw();
  }

  #draw(): void {
    if (!this.#isOpen() || !this.#last || this.#guard.held()) return;
    this.#drawBody(this.#last);
    this.#drawActions(this.#last.event, !this.#missing);
  }

  close(): void {
    this.#hide(false);
  }

  #isOpen(): boolean {
    return !this.#parts.element.hidden;
  }

  async #load(): Promise<void> {
    const ref = this.#ref;
    if (!ref) return;
    const asked = this.#loads.ask();
    this.#loading = true;
    this.#failed = false;
    this.#draw();
    try {
      const answer = await this.#options.api.call('calendars.event', {
        calendarId: ref.calendarId,
        eventId: ref.id,
      });
      if (asked.stale()) return;
      this.#missing = answer === null;
      if (answer) this.#details = answer;
    } catch {
      if (asked.stale()) return;
      this.#failed = true;
    }
    this.#loading = false;
    this.#draw();
  }

  /** The title, the buttons and whether the event is gone. */
  #drawActions(event: CalendarEvent, found: boolean): void {
    const { title, gone, join, note } = this.#parts;
    const heading = event.title || 'Busy';
    if (title.textContent !== heading) title.textContent = heading;
    gone.hidden = found;
    join.hidden = !event.callUrl || !found;
    join.title = event.callUrl
      ? `Open the ${callName(event.callUrl)} call`
      : '';
    note.hidden = !found;
    const caption = this.#makingNote
      ? 'Opening…'
      : event.notePageId
        ? 'Open meeting note'
        : 'Meeting note';
    if (note.textContent !== caption) note.textContent = caption;
    // Busy, it keeps focus: `disabled` would drop it to the page.
    if (this.#makingNote) note.setAttribute('aria-disabled', 'true');
    else note.removeAttribute('aria-disabled');
    // A button that went (the event was dropped) hands focus to the title.
    // Chromium may already have dropped it to the page: everything else is
    // inert, so focus outside the dialog means it lost it.
    const focused = document.activeElement;
    const lost =
      !this.element.contains(focused) || !!focused?.closest('[hidden]');
    if (lost) title.focus();
  }

  /** The calendar, facts and description, unless what they show is the same. */
  #drawBody({ event, calendar }: ShownEvent): void {
    const organizer = this.#details?.organizer ?? '';
    const text = this.#details?.description ?? '';
    const parts = this.#parts;
    if (parts.calendar.textContent !== calendar.name) {
      parts.calendar.replaceChildren(
        el('span', { className: 'event-details-dot' }),
        calendar.name,
      );
    }
    parts.calendar.dataset.color = calendar.color;
    this.#facts(event, organizer, this.#drawn === undefined);
    const key = JSON.stringify([
      text,
      this.#loading && !this.#details,
      this.#failed,
    ]);
    if (key === this.#drawn) return;
    this.#drawn = key;
    const body = parts.description.querySelector<HTMLElement>(
      '.event-details-text',
    );
    if (body && text && !this.#failed) {
      updateLinkedText(body, text, (url) => this.#openLink(url));
    } else {
      parts.description.replaceChildren(...this.#descriptionPart(text));
    }
  }

  /** The description, or what stands in for it while it can't show. */
  #descriptionPart(text: string): HTMLElement[] {
    if (this.#loading && !this.#details) {
      return [el('p', { className: 'hint', textContent: 'Loading…' })];
    }
    if (this.#failed) {
      return [
        el(
          'p',
          { className: 'hint' },
          'The description could not load. ',
          button('Try again', () => void this.#load(), {
            className: 'quiet small',
          }),
        ),
      ];
    }
    if (!text) return [];
    const body = el('p', { className: 'event-details-text' });
    updateLinkedText(body, text, (url) => this.#openLink(url));
    return [
      el('h3', { className: 'section-label', textContent: 'Description' }),
      body,
    ];
  }

  #openLink(url: string): void {
    this.#options.api.openWebLink(url).catch(this.#options.onError);
  }

  #joinNow(): void {
    const shown = this.#ref && this.#options.find(this.#ref);
    if (!shown) return;
    joinCall(this.#options.api, shown.event, this.#options.onError);
    this.#hide();
  }

  async #openNote(): Promise<void> {
    const shown = this.#ref && this.#options.find(this.#ref);
    if (!shown || this.#makingNote) return;
    const asked = this.#notes.ask();
    this.#makingNote = true;
    this.#draw();
    try {
      const { page } = await this.#options.api.call('calendars.meetingNote', {
        calendarId: shown.event.calendarId,
        eventId: shown.event.id,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (asked.stale()) return;
      this.#hide(false);
      this.#options.openPage(page.id);
    } catch (error) {
      if (!asked.stale()) this.#options.onError(error);
    } finally {
      this.#makingNote = false;
      this.#draw();
    }
  }

  /** Closes, and gives focus back to the event, as drawn now, unless told not to. */
  #hide(refocus = true): void {
    if (!this.#isOpen()) return;
    this.element.hidden = true;
    setOthersInert(this.element, false);
    this.#loads.drop();
    this.#notes.drop();
    const opener = this.#opener;
    if (!refocus || !opener) return;
    const key = opener.dataset.focusKey;
    // The event as redrawn where it was pressed, on a day that shows: a
    // hidden view or another day may hold a button with the same key.
    const target =
      opener.isConnected || !key
        ? opener
        : [
            ...this.#area.querySelectorAll<HTMLElement>(
              `[data-focus-key="${CSS.escape(key)}"]`,
            ),
          ].find((candidate) => candidate.checkVisibility());
    target?.focus();
  }
}
