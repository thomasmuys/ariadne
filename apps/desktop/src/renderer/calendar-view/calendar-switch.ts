import { z } from 'zod';
import { addJoinCommand } from '../calendars/join-next.ts';
import { openWhenConnected } from '../follow-host.ts';
import type { MainViews, MainViewSpec } from '../main-view.ts';
import type { Shell } from '../shell.ts';
import { CALENDAR_RANGE_LABELS, CALENDAR_RANGES } from './calendar-range.ts';
import { createCalendarView, type CalendarView } from './calendar-view.ts';

/** The meeting main asks to show, after a click on its notification. */
const OpenedEvent = z.object({
  calendarId: z.string().max(100),
  id: z.string().max(2000),
  start: z.iso.datetime(),
});

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const CALENDAR_VIEW: MainViewSpec = {
  name: 'calendar',
  label: 'Calendar',
  icon: 'calendar',
  title: 'See your meetings and the tasks due by day, week or month',
  after: 'open-tasks',
  region: 'Calendar',
  className: 'view full',
  needsHost: true,
  keywords: [
    'events',
    'meetings',
    'agenda',
    'schedule',
    'week',
    'day',
    'month',
  ],
};

export interface CalendarSwitchOptions {
  views: MainViews;
  shell: Pick<
    Shell,
    | 'api'
    | 'commands'
    | 'connected'
    | 'taskList'
    | 'selectedProject'
    | 'showTasks'
    | 'leaveForPage'
    | 'loadTasks'
    | 'takeTasks'
    | 'showNotice'
    | 'showError'
  >;
}

/**
 * The Calendar view in the main window: its sidebar row after Tasks,
 * commands that open it on today or on a day, week or month, and one that
 * joins the meeting under way or next.
 */
export function createCalendarSwitch({
  views,
  shell,
}: CalendarSwitchOptions): CalendarView {
  const calendar = views.add(CALENDAR_VIEW, (root) =>
    createCalendarView({
      root,
      api: shell.api,
      tasks: () => shell.taskList,
      project: () => shell.selectedProject,
      openTask: (id) => shell.showTasks(id),
      openPage: (id) => shell.leaveForPage(id),
      takeTask: (task) => shell.takeTasks([task]),
      loadTasks: () => shell.loadTasks(),
      showNotice: shell.showNotice,
      onError: (error) => shell.showError(error),
    }),
  );
  const open = (then: (view: CalendarView) => void) => {
    calendar.show();
    then(calendar.view);
  };
  shell.commands.add(
    {
      id: 'calendar.today',
      title: 'Show today in the calendar',
      keywords: ['calendar', 'today', 'now', 'agenda'],
      enabled: () => shell.connected,
      run: () => open((view) => view.showToday()),
    },
    ...CALENDAR_RANGES.map((range) => ({
      id: `calendar.${range}`,
      title: `Show the calendar by ${CALENDAR_RANGE_LABELS[range].toLowerCase()}`,
      keywords: ['calendar', 'view', range],
      enabled: () => shell.connected,
      run: () => open((view) => view.showRange(range)),
    })),
  );
  // A click on a meeting's notification shows its details.
  openWhenConnected<string>(
    shell.api,
    (listener) => shell.api.onOpenEvent(listener),
    (asked) => {
      const ref = OpenedEvent.safeParse(safeJson(asked));
      if (ref.success) open((view) => view.openEvent(ref.data));
    },
  );
  addJoinCommand({
    api: shell.api,
    commands: shell.commands,
    connected: () => shell.connected,
    showNotice: shell.showNotice,
    onError: (error) => shell.showError(error),
  });
  return calendar.view;
}
