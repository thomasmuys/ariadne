import type { TimeEntry } from '@ariadne/contracts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const pad = (n: number) => String(n).padStart(2, '0');

/** Time spent in hours and minutes: `2h 05m`, `25m`. */
export function durationText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / MINUTE);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${pad(minutes % 60)}m` : `${minutes}m`;
}

/** A running timer as a clock: `0:12:34`. */
export function clockText(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  return `${hours}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

/** What the entry form shows: a local day and times, as the inputs take them. */
export interface EntryInputs {
  /** `YYYY-MM-DD`. */
  day: string;
  /** `HH:MM`. */
  from: string;
  /** `HH:MM`, or empty while the entry runs. */
  to: string;
}

function localParts(date: Date): { day: string; time: string } {
  return {
    day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** The form's values for an entry, in local time. */
export function inputsFromEntry(entry: TimeEntry): EntryInputs {
  const start = localParts(new Date(entry.startedAt));
  return {
    day: start.day,
    from: start.time,
    to: entry.endedAt ? localParts(new Date(entry.endedAt)).time : '',
  };
}

/** The form's values for a new entry: the hour before `now`. */
export function newEntryInputs(now: Date): EntryInputs {
  const start = localParts(new Date(now.getTime() - HOUR));
  return { day: start.day, from: start.time, to: localParts(now).time };
}

function localTime(day: string, time: string): Date | undefined {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const clock = /^(\d{2}):(\d{2})/.exec(time);
  if (!date || !clock) return undefined;
  const [, y, m, d] = date.map(Number) as [number, number, number, number];
  const [, h, min] = clock.map(Number) as [number, number, number];
  return new Date(y, m - 1, d, h, min);
}

/**
 * The start and end the form's values mean, or undefined when one is
 * missing. An end at or before the start is on the next day, so an entry can
 * run past midnight. An empty end means none, for a running entry.
 */
export function timesFromInputs({
  day,
  from,
  to,
}: EntryInputs): { startedAt: string; endedAt: string | null } | undefined {
  const start = localTime(day, from);
  if (!start) return undefined;
  if (to === '') return { startedAt: start.toISOString(), endedAt: null };
  const end = localTime(day, to);
  if (!end) return undefined;
  if (end <= start) end.setDate(end.getDate() + 1);
  return { startedAt: start.toISOString(), endedAt: end.toISOString() };
}

/**
 * The times an edit of `entry` asks for. A start or end left as it was keeps
 * its stored value, so editing one side of an entry longer than a day never
 * cuts the other.
 */
export function editedTimes(
  entry: TimeEntry,
  inputs: EntryInputs,
): { startedAt: string; endedAt: string | null } | undefined {
  const times = timesFromInputs(inputs);
  if (!times) return undefined;
  const before = inputsFromEntry(entry);
  const sameDay = inputs.day === before.day;
  return {
    startedAt:
      sameDay && inputs.from === before.from
        ? entry.startedAt
        : times.startedAt,
    endedAt: sameDay && inputs.to === before.to ? entry.endedAt : times.endedAt,
  };
}

/** An entry's day and times for its row: `Thu 10 Dec, 09:00 – 09:25`. */
export function entryRangeText(entry: TimeEntry): string {
  const start = new Date(entry.startedAt);
  const day = start.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const time = (date: Date) =>
    date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const end = entry.endedAt ? time(new Date(entry.endedAt)) : 'now';
  return `${day}, ${time(start)} – ${end}`;
}
