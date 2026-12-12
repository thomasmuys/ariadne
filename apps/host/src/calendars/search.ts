import {
  localDay,
  type EventSearchHit,
  type RpcParams,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { matchQuery } from '../search.ts';
import { scopeTerms } from '../search-scope.ts';

interface Match extends Omit<EventSearchHit, 'allDay'> {
  allDay: number;
  seriesId: string | null;
}

/** Occurrences looked at per wanted hit, so a huge feed can't be walked whole. */
const SCAN_PER_HIT = 50;

/**
 * Filter occurrences before choosing one per series: a rescheduled meeting
 * may have a different room, title or day. A meeting still in progress
 * counts as upcoming. If a series has ended, show its most recent match.
 */
export function searchEvents(
  db: WorkspaceDb,
  { query, limit, ...span }: RpcParams<'calendars.search'>,
  now: Date,
): EventSearchHit[] {
  const match = matchQuery(query);
  if (!match && query.trim()) return [];
  // Timed events are stored as instants. A whole day starts at local midnight.
  const scope = scopeTerms(span, { changed: 'starts' });
  const rows = db.$client
    .prepare<string[], Match>(
      `
    WITH matches AS (
      SELECT calendar_id AS calendarId, id, series_id AS seriesId, title,
        location, start, end, all_day AS allDay, call_url AS callUrl,
        CASE WHEN all_day THEN strftime('%Y-%m-%dT%H:%M:%fZ', start, 'utc')
             ELSE start END AS starts,
        end <= CASE WHEN all_day THEN ? ELSE ? END AS past
      FROM calendar_events
      WHERE ${match ? 'rowid IN (SELECT rowid FROM calendar_event_search WHERE calendar_event_search MATCH ?)' : '1'}
    )
    SELECT calendarId, id, seriesId, title, location, start, end, allDay, callUrl
    FROM matches WHERE 1 = 1 ${scope.sql}
    ORDER BY past, CASE WHEN NOT past THEN starts END, starts DESC, calendarId, id
  `,
    )
    .iterate(
      localDay(now),
      now.toISOString(),
      ...(match ? [match] : []),
      ...scope.args,
    );
  const hits: EventSearchHit[] = [];
  const seen = new Set<string>();
  let scanned = 0;
  for (const { seriesId, allDay, ...event } of rows) {
    // A series with thousands of matching occurrences stops here: its
    // best ones came first.
    if (++scanned > limit * SCAN_PER_HIT) break;
    if (seriesId !== null) {
      const key = `${event.calendarId}/${seriesId}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    hits.push({ ...event, allDay: Boolean(allDay) });
    if (hits.length === limit) break;
  }
  return hits;
}
