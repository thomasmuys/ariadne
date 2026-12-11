import { callServiceOf, type CalendarEvent } from '@ariadne/contracts';
import type { NoticeText } from '../notices/shown.ts';

/** Longest title a notification shows; the system cuts it shorter anyway. */
const MAX_TITLE_CHARS = 120;

/** Hours and minutes in the user's locale, made once (lessons: formatters). */
const TIME = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

/** When the meeting starts, said from `now`. */
function startText(start: number, now: number): string {
  const minutes = Math.round((start - now) / 60_000);
  if (minutes > 1) return `Starts in ${minutes} minutes`;
  if (minutes === 1) return 'Starts in 1 minute';
  if (minutes === 0) return 'Starts now';
  if (minutes === -1) return 'Started 1 minute ago';
  return `Started ${-minutes} minutes ago`;
}

/**
 * A meeting's notification: its title, when it starts from now, its time
 * and its call, such as "Starts in 5 minutes · 14:00–15:00 · Zoom call".
 */
export function meetingNotice(
  event: Pick<CalendarEvent, 'title' | 'start' | 'end' | 'callUrl'>,
  now = new Date(),
): NoticeText {
  const clean = event.title.replace(/\s+/g, ' ').trim() || 'Busy';
  const title =
    clean.length > MAX_TITLE_CHARS
      ? `${clean.slice(0, MAX_TITLE_CHARS - 1)}…`
      : clean;
  const start = new Date(event.start);
  const parts = [
    startText(start.getTime(), now.getTime()),
    `${TIME.format(start)}–${TIME.format(new Date(event.end))}`,
  ];
  const service = event.callUrl ? callServiceOf(event.callUrl) : null;
  if (service) parts.push(`${service} call`);
  return { title, body: parts.join(' · ') };
}
