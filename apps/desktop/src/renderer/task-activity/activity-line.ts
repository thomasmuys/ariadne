import type { TaskActivityEntry } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { activityTime, type EntryText } from './activity-text.ts';

/**
 * An entry's line: who (an agent run's name opens the run), what, and
 * when, with the exact time on hover.
 */
export function activityLine(
  entry: TaskActivityEntry,
  text: EntryText,
  { openRun, now }: { openRun(id: string): void; now: Date },
): HTMLParagraphElement {
  const line = el('p', { className: 'task-activity-line' });
  const actor = text.runId
    ? button(text.actor, () => openRun(text.runId ?? ''), {
        className: 'task-activity-actor link-button',
        title: 'Open the run',
      })
    : el('strong', {
        className: 'task-activity-actor',
        textContent: text.actor,
      });
  if (text.runId) actor.dataset.focusKey = `activity:run:${entry.id}`;
  line.append(actor, ` ${text.summary}`, activityTimeElement(entry.at, now));
  return line;
}

/** When something happened, short, with the exact time on hover. */
export function activityTimeElement(iso: string, now: Date): HTMLTimeElement {
  return el('time', {
    className: 'task-activity-time',
    dateTime: iso,
    textContent: activityTime(iso, now),
    title: new Date(iso).toLocaleString(),
  });
}
