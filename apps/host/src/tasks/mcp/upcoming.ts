import {
  addDays,
  eventDays,
  localDay,
  upcoming,
  upcomingDays,
  isArchived,
  type CalendarEvent,
  type Project,
  type Task,
} from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CalendarStore } from '../../calendars/store.ts';
import type { TaskStore } from '../store.ts';
import { ProjectRef, projectName } from '../../mcp-projects.ts';
import { lines, text, type ToolResult } from './text.ts';

/** Most tasks Later lists; list_tasks with due later has the rest. */
export const MAX_LATER_TASKS = 100;

/** The calendars Upcoming reads events from. */
export type UpcomingCalendars = Pick<CalendarStore, 'list' | 'events'>;

export interface UpcomingTools {
  tasks: TaskStore;
  /** The user's calendars; left out, Upcoming lists tasks alone. */
  calendars?: UpcomingCalendars | undefined;
  scope: (ref: string | undefined) => Project | undefined;
  /** Every project, so All projects leaves archived ones out, as the app does. */
  projects?: (() => readonly Project[]) | undefined;
  guard: <A>(run: (args: A) => ToolResult) => (args: A) => ToolResult;
}

/** The time of day an instant shows on this computer: "09:30". */
const timeOf = (instant: string) => {
  const date = new Date(instant);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const dayOfInstant = (instant: string) => localDay(new Date(instant));

/** The weekday of `day`: "Friday". */
const weekday = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    timeZone: 'UTC',
  });

/**
 * An event as a line on `day`: `  - 09:30–10:00 Standup (Work)`, with its
 * call link when it has one.
 */
function eventLine(
  event: CalendarEvent,
  day: string,
  calendar: string,
): string {
  const { first, last } = eventDays(event, dayOfInstant);
  const when =
    event.allDay || (day !== first && day !== last)
      ? 'all day'
      : day === first && day === last
        ? `${timeOf(event.start)}–${timeOf(event.end)}`
        : day === first
          ? `from ${timeOf(event.start)}`
          : `until ${timeOf(event.end)}`;
  const where = event.location ? `, ${event.location}` : '';
  const call = event.callUrl ? `, call: ${event.callUrl}` : '';
  return `- ${when} ${event.title || 'Busy'}${where} (${calendar})${call}`;
}

/** Each day's events from the shown calendars, in time order. */
function eventsByDay(
  calendars: UpcomingCalendars | undefined,
  days: readonly string[],
): Map<string, string[]> {
  const byDay = new Map<string, string[]>();
  const first = days[0];
  const last = days.at(-1);
  if (!calendars || !first || !last) return byDay;
  const shown = new Map(
    calendars
      .list()
      .filter((c) => c.shown)
      .map((c) => [c.id, c.name]),
  );
  // A day more on each side: the computer's zone may be far off UTC.
  const events = calendars
    .events(addDays(first, -1), addDays(last, 2))
    .filter((event) => shown.has(event.calendarId))
    .sort((a, b) => a.start.localeCompare(b.start));
  for (const day of days) {
    const shownOn = events.filter((event) => {
      const covered = eventDays(event, dayOfInstant);
      return covered.first <= day && day <= covered.last;
    });
    // All-day ones first, as the app shows them.
    shownOn.sort((a, b) => Number(b.allDay) - Number(a.allDay));
    byDay.set(
      day,
      shownOn.map((event) =>
        eventLine(event, day, shown.get(event.calendarId) ?? 'Calendar'),
      ),
    );
  }
  return byDay;
}

/** The tasks of `project`, or of every project not archived. */
function inScope(
  all: readonly Task[],
  project: Project | undefined,
  projects: readonly Project[],
): Task[] {
  if (project) return all.filter((t) => t.projectId === project.id);
  const archived = new Set(projects.filter(isArchived).map((p) => p.id));
  return all.filter((t) => t.projectId === null || !archived.has(t.projectId));
}

/** Later as text, at most `MAX_LATER_TASKS` tasks, from `firstLater` on. */
function laterText(
  weeks: readonly { day: string; tasks: Task[] }[],
  firstLater: string,
  listed: (list: readonly Task[]) => string,
): string[] {
  let room = MAX_LATER_TASKS;
  const later: string[] = [];
  let left = 0;
  for (const { day, tasks: due } of weeks) {
    const taken = due.slice(0, Math.max(0, room));
    room -= taken.length;
    left += due.length - taken.length;
    // The first week may start inside the seven days: from the day after.
    const from = day < firstLater ? firstLater : day;
    if (taken.length > 0)
      later.push(`Due ${from} to ${addDays(day, 6)}:\n${listed(taken)}`);
  }
  const parts = later.length > 0 ? [`Later:\n${later.join('\n')}`] : [];
  if (left > 0)
    parts.push(
      `And ${left} more later: list_tasks with due later lists them (with some of the days above too).`,
    );
  return parts;
}

/** Upcoming as text, as the app's Upcoming view lists it. */
export function upcomingText(
  {
    tasks,
    calendars,
    projects,
  }: Pick<UpcomingTools, 'tasks' | 'calendars' | 'projects'>,
  project: Project | undefined,
  today: string = localDay(),
): string {
  const all = tasks.list();
  const shown = inScope(all, project, projects?.() ?? []);
  const groups = upcoming(shown, today);
  const listed = (list: readonly Task[]) => lines(tasks, list, all);
  const days = upcomingDays(today);
  const events = eventsByDay(calendars, days);
  const parts = [
    `Today is ${weekday(today)} ${today}.${project ? ` Only tasks in ${projectName(project)} are listed.` : ''}`,
  ];
  if (groups.overdue.length > 0)
    parts.push(`Overdue (not done):\n${listed(groups.overdue)}`);
  for (const { day, tasks: due } of groups.days) {
    const dayEvents = events.get(day) ?? [];
    const body = [
      ...(dayEvents.length > 0 ? [`Events:\n${dayEvents.join('\n')}`] : []),
      ...(due.length > 0 ? [`Tasks due:\n${listed(due)}`] : []),
    ];
    parts.push(
      `${weekday(day)} ${day}${day === today ? ' (today)' : ''}:\n${
        body.length > 0 ? body.join('\n') : 'Nothing due.'
      }`,
    );
  }
  parts.push(
    ...laterText(groups.later, addDays(days.at(-1) ?? today, 1), listed),
  );
  return parts.join('\n\n');
}

/**
 * Upcoming for agents and the assistant: the same days, events and tasks
 * the app's Upcoming view shows.
 */
export function registerUpcomingTools(
  server: McpServer,
  tools: UpcomingTools,
): void {
  server.registerTool(
    'list_upcoming',
    {
      title: 'List upcoming',
      description:
        "List what is coming: the tasks overdue, then each of the next seven days (today first) with the events from the user's calendars and the tasks due that day, then the tasks due later, by week. Give a project to list only its tasks. Move a task to another day with update_task's due date, and finish one with its status.",
      inputSchema: { project: ProjectRef.optional() },
      annotations: { readOnlyHint: true },
    },
    tools.guard(({ project }: { project?: string | undefined }) =>
      text(upcomingText(tools, tools.scope(project))),
    ),
  );
}
