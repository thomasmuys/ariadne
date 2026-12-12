import type { LabelColor } from '@ariadne/contracts';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { pages } from './schema.ts';

// Calendars live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * A calendar's `url` when it has no link: backups leave links out, so a
 * calendar restored on another computer waits for the user to paste it.
 */
export const NO_CALENDAR_LINK = '';

/** Calendars the workspace subscribes to by their ICS link. */
export const calendars = sqliteTable('calendars', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  /** The name the user gave it; null to use the feed's own. */
  name: text('name'),
  /** The name the feed gives itself (`X-WR-CALNAME`), from the last fetch. */
  feedName: text('feed_name'),
  color: text('color').$type<LabelColor>().notNull(),
  shown: integer('shown', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
  syncedAt: text('synced_at'),
  problem: text('problem'),
});

/**
 * The occurrences of a calendar's events from its last fetch, kept for
 * offline use. Starts and ends are days for all-day events and UTC instants
 * otherwise, so both compare as text.
 */
export const calendarEvents = sqliteTable(
  'calendar_events',
  {
    calendarId: text('calendar_id')
      .notNull()
      .references(() => calendars.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    /** The feed UID shared by a series, null for a single event. */
    seriesId: text('series_id'),
    title: text('title').notNull(),
    location: text('location').notNull(),
    /** Who is invited, by name or address, as a JSON array of strings. */
    attendees: text('attendees', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    allDay: integer('all_day', { mode: 'boolean' }).notNull(),
    start: text('start').notNull(),
    end: text('end').notNull(),
    /** Plain text for word search and the event’s details. */
    description: text('description').notNull().default(''),
    organizer: text('organizer').notNull().default(''),
    /** Its Teams, Meet, Zoom or Webex link, which Join opens. */
    callUrl: text('call_url'),
    /**
     * The addresses of attendees who declined it, lower case, as a JSON
     * array: a meeting the user declined gets no notification.
     */
    declinedBy: text('declined_by', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
  },
  (table) => [
    primaryKey({ columns: [table.calendarId, table.id] }),
    index('calendar_events_start').on(table.start),
  ],
);

/**
 * The meeting note made for an event occurrence. Kept apart from the events,
 * which each fetch replaces, so the link outlives a fetch. Removing the
 * calendar or deleting the page for good drops it.
 */
export const calendarEventNotes = sqliteTable(
  'calendar_event_notes',
  {
    calendarId: text('calendar_id')
      .notNull()
      .references(() => calendars.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.calendarId, table.eventId] })],
);

/**
 * The meeting notifications already handed out, one per event occurrence
 * and start, so each meeting notifies once, also across restarts, and once
 * more when it moves. Rows for meetings long started are dropped.
 */
export const calendarAlerts = sqliteTable(
  'calendar_alerts',
  {
    calendarId: text('calendar_id')
      .notNull()
      .references(() => calendars.id, { onDelete: 'cascade' }),
    eventId: text('event_id').notNull(),
    start: text('start').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.calendarId, table.eventId, table.start] }),
  ],
);
