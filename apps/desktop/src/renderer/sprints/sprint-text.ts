import {
  currentSprint,
  openSprints,
  type Sprint,
  type Task,
} from '@ariadne/contracts';
import { addDays, toTime } from '../tasks/task-calendar.ts';

/** How long a first sprint runs, in days. */
const DEFAULT_DAYS = 14;

/** Whole days from `from` to `to`. */
const daysBetween = (from: string, to: string) =>
  Math.round((toTime(to) - toTime(from)) / 86_400_000);

/** A day for people: `14 Dec`, with the year when it is not this year's. */
function dayText(day: string, today: string): string {
  return new Date(toTime(day)).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

/** A sprint's days, such as `14 Dec – 27 Dec`. */
export function sprintDays(
  sprint: Pick<Sprint, 'startDate' | 'endDate'>,
  today: string,
): string {
  return `${dayText(sprint.startDate, today)} – ${dayText(sprint.endDate, today)}`;
}

/** Where an open sprint stands on `today`: not started, days left, or over. */
export function sprintTiming(sprint: Sprint, today: string): string {
  if (today < sprint.startDate) {
    const days = daysBetween(today, sprint.startDate);
    return days === 1 ? 'Starts tomorrow' : `Starts in ${days} days`;
  }
  const left = daysBetween(today, sprint.endDate);
  if (left === 0) return 'Last day';
  if (left > 0) return left === 1 ? '1 day left' : `${left} days left`;
  return left === -1 ? 'Ended yesterday' : `Ended ${-left} days ago`;
}

/** The sprint filter's choices, as value and text. */
export function sprintFilterOptions(
  sprints: readonly Sprint[],
): [string, string][] {
  const current = currentSprint(sprints);
  return [
    ['any', 'Any sprint'],
    [
      'current',
      current ? `Current sprint (${current.name})` : 'Current sprint',
    ],
    ['none', 'Backlog'],
    ...openSprints(sprints)
      .filter((sprint) => sprint !== current)
      .map((sprint): [string, string] => [sprint.id, sprint.name]),
  ];
}

/**
 * The sprints a task can be put in, as value and text: the backlog (an empty
 * value) and every open sprint. A closed sprint the task is still in shows
 * too, so the field says where it is.
 */
export function sprintChoices(
  sprints: readonly Sprint[],
  task: Pick<Task, 'sprintId'>,
): { value: string; text: string; disabled: boolean }[] {
  const choices = [
    { value: '', text: 'Backlog', disabled: false },
    ...openSprints(sprints).map((sprint) => ({
      value: sprint.id,
      text: sprint.name,
      disabled: false,
    })),
  ];
  if (task.sprintId && !choices.some((c) => c.value === task.sprintId)) {
    const own = sprints.find((sprint) => sprint.id === task.sprintId);
    choices.push({
      value: task.sprintId,
      text: own ? `${own.name} (closed)` : 'Sprint',
      disabled: true,
    });
  }
  return choices;
}

/**
 * Name and days for the next sprint: it starts the day after the last one
 * ends (or today, if that has passed) and runs as long; the first runs two
 * weeks from today.
 */
export function nextSprintDraft(
  sprints: readonly Sprint[],
  today: string,
): { name: string; startDate: string; endDate: string } {
  const last = [...sprints]
    .sort((a, b) => a.endDate.localeCompare(b.endDate))
    .at(-1);
  const days = last
    ? daysBetween(last.startDate, last.endDate) + 1
    : DEFAULT_DAYS;
  const after = last ? addDays(last.endDate, 1) : today;
  const startDate = after > today ? after : today;
  const names = new Set(sprints.map((sprint) => sprint.name.toLowerCase()));
  let number = sprints.length + 1;
  while (names.has(`sprint ${number}`)) number += 1;
  return {
    name: `Sprint ${number}`,
    startDate,
    endDate: addDays(startDate, days - 1),
  };
}

/** The open sprint that runs next after `sprint`, if one is planned. */
export function sprintAfter(
  sprints: readonly Sprint[],
  sprint: Sprint,
): Sprint | undefined {
  return openSprints(sprints).find(
    (other) => other.id !== sprint.id && other.startDate >= sprint.startDate,
  );
}

/** How many tasks are in `sprint`, and how many of them are done. */
export function sprintProgress(
  tasks: readonly Task[],
  sprint: Pick<Sprint, 'id'>,
): { done: number; total: number } {
  const inside = tasks.filter((task) => task.sprintId === sprint.id);
  return {
    done: inside.filter((task) => task.status === 'done').length,
    total: inside.length,
  };
}
