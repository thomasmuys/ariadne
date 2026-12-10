import {
  PAGE_CONTENT_FIELD,
  type CalendarEvent,
  type Page,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import type { WorkspaceDb } from '../db/index.ts';
import { escape } from '../markdown/chips.ts';
import { fromMarkdown } from '../markdown/parse.ts';
import { noteTemplate, notesParent } from '../note-pages.ts';
import type { PageStore } from '../pages.ts';
import { RpcError } from '../rpc.ts';
import type { TaskStore } from '../tasks/store.ts';
import type { TemplateService } from '../templates.ts';
import { shiftDay } from './ics.ts';
import type { CalendarStore } from './store.ts';

/** The user's own template by this title wins over the starter. */
export const MEETING_TEMPLATE_TITLE = 'Meeting notes';
/** The page meeting notes go under. */
export const MEETINGS_PARENT_TITLE = 'Meetings';
const PARENT_KEY = 'meeting_notes_parent';
/** Room left in a page title for the day after the event's title. */
const MAX_TITLE = 450;

/** The lines of the template that get the event's details. */
interface Fields {
  Date: string;
  Attendees: string;
}

/** A day as the app writes it in titles: `Thursday 10 December 2026`. */
function dayText(instantOrDay: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone,
  })
    .format(instantOrDay)
    .replace(',', '');
}

function timeText(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(instant);
}

/**
 * When an event is, in words: `Thursday 10 December 2026, 09:30 to 10:00`,
 * with the end's day too when it ends on another one. All-day events give
 * their days only.
 */
export function meetingWhen(event: CalendarEvent, timeZone: string): string {
  if (event.allDay) {
    const first = dayText(new Date(`${event.start}T12:00:00Z`), 'UTC');
    const lastDay = shiftDay(event.end, -1);
    if (lastDay <= event.start) return first;
    return `${first} to ${dayText(new Date(`${lastDay}T12:00:00Z`), 'UTC')}`;
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  const startDay = dayText(start, timeZone);
  const endDay = dayText(end, timeZone);
  const until =
    endDay === startDay
      ? timeText(end, timeZone)
      : `${endDay}, ${timeText(end, timeZone)}`;
  return `${startDay}, ${timeText(start, timeZone)} to ${until}`;
}

/** The plain text of a paragraph, marks aside. */
function textOf(block: Y.XmlElement): string {
  return block
    .toArray()
    .map((child) =>
      child instanceof Y.XmlText
        ? (child.toDelta() as { insert: unknown }[])
            .map((part) => (typeof part.insert === 'string' ? part.insert : ''))
            .join('')
        : '',
    )
    .join('');
}

/**
 * Fills the template's `Date:` and `Attendees:` lines (bold or not) with the
 * event's details. Lines the template doesn't have go at the top.
 */
export function fillFields(doc: Y.Doc, fields: Fields): void {
  const content = doc.getXmlFragment(PAGE_CONTENT_FIELD);
  const line = (label: string, value: string) =>
    fromMarkdown(`**${label}:** ${escape(value)}`);
  const missing: Y.XmlElement[] = [];
  doc.transact(() => {
    for (const label of ['Date', 'Attendees'] as const) {
      const value = fields[label];
      const index = content
        .toArray()
        .findIndex(
          (block) =>
            block instanceof Y.XmlElement &&
            block.nodeName === 'paragraph' &&
            textOf(block).trim().toLowerCase() === `${label.toLowerCase()}:`,
        );
      if (index === -1) {
        missing.push(...line(label, value));
        continue;
      }
      content.delete(index, 1);
      content.insert(index, line(label, value));
    }
    if (missing.length > 0) content.insert(0, missing);
  });
}

export interface MeetingNotesOptions {
  db: WorkspaceDb;
  store: CalendarStore;
  pages: PageStore;
  tasks: TaskStore;
  templates: TemplateService;
}

/**
 * Meeting notes: one page per event occurrence, made from the meeting
 * template under a Meetings page, and linked from the event.
 */
export class MeetingNotes {
  readonly #options: MeetingNotesOptions;

  constructor(options: MeetingNotesOptions) {
    this.#options = options;
  }

  /**
   * The event's note, made first if it has none or its page is in the
   * trash. Clients hear about the new page once it is committed.
   */
  open(
    calendarId: string,
    eventId: string,
    timeZone: string,
  ): { page: Page; created: boolean } {
    const { db, store, pages, tasks } = this.#options;
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone });
    } catch {
      throw new RpcError('bad_request', `Unknown time zone: ${timeZone}`);
    }
    return pages.hold(() =>
      tasks.hold(() =>
        db.transaction(() => {
          const event = store.event(calendarId, eventId);
          if (!event) {
            throw new RpcError(
              'bad_request',
              'That event is no longer in the calendar.',
            );
          }
          const all = pages.list();
          const linked = all.find((page) => page.id === event.notePageId);
          if (linked) return { page: linked, created: false };
          const page = this.#create(event, timeZone, all);
          store.linkNote(calendarId, eventId, page.id);
          return { page, created: true };
        }),
      ),
    );
  }

  #create(event: CalendarEvent, timeZone: string, all: readonly Page[]): Page {
    const { db, pages, templates } = this.#options;
    const parentId = notesParent({ db, pages }, all, {
      key: PARENT_KEY,
      title: MEETINGS_PARENT_TITLE,
    });
    const day = event.allDay
      ? dayText(new Date(`${event.start}T12:00:00Z`), 'UTC')
      : dayText(new Date(event.start), timeZone);
    const title = `${(event.title || 'Meeting').slice(0, MAX_TITLE)}, ${day}`;
    const { page } = templates.create(
      noteTemplate(all, MEETING_TEMPLATE_TITLE, 'meeting-notes'),
      parentId,
      title,
    );
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, pages.load(page.id));
      const before = Y.encodeStateVector(doc);
      fillFields(doc, {
        Date: meetingWhen(event, timeZone),
        Attendees: event.attendees.join(', '),
      });
      pages.applyUpdate(page.id, Y.encodeStateAsUpdate(doc, before));
    } finally {
      doc.destroy();
    }
    return page;
  }
}
