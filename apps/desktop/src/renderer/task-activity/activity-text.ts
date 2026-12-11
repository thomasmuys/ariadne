import {
  activityChangeText,
  activityKindText,
  actorText,
  listText,
  type TaskActivityEntry,
} from '@ariadne/contracts';

/**
 * A day (`2026-12-31`) as an entry shows it: `31 Dec`, with the year when
 * it is not this year.
 */
export function activityDay(day: string, now = new Date()): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    ...(y === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/**
 * When an entry happened, short: `Just now`, `5 min ago`, the time today,
 * `Yesterday 14:05`, else the date.
 */
export function activityTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const clock = at.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (at.toDateString() === now.toDateString()) return clock;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (at.toDateString() === yesterday.toDateString())
    return `Yesterday ${clock}`;
  return at.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** What one entry shows: who, what in a sentence, and the rest as a list. */
export interface EntryText {
  actor: string;
  /** The run to link the actor to, for an agent run. */
  runId: string | null;
  /** The rest of the sentence after the actor's name. */
  summary: string;
  /** One line per change when there are too many for one sentence. */
  details: string[];
}

/** More parts than this make a list under the entry instead of one sentence. */
const SENTENCE_PARTS = 2;

export function entryText(
  entry: TaskActivityEntry,
  now = new Date(),
): EntryText {
  const kind = activityKindText(entry);
  const changes = entry.changes.map((change) =>
    activityChangeText(change, (day) => activityDay(day, now)),
  );
  const parts = [kind, ...changes].filter(Boolean);
  const runId = entry.actor.kind === 'agent' ? entry.actor.runId : null;
  const actor = actorText(entry.actor);
  if (parts.length <= SENTENCE_PARTS)
    return { actor, runId, summary: listText(parts), details: [] };
  return {
    actor,
    runId,
    summary: kind || `made ${changes.length} changes`,
    details: changes,
  };
}
