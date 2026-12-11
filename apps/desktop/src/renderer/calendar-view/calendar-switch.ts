import type { Task } from '@ariadne/contracts';
import type { MainViews, MainViewSpec } from '../main-view.ts';
import type { Shell } from '../shell.ts';
import { CALENDAR_RANGE_LABELS, CALENDAR_RANGES } from './calendar-range.ts';
import { createCalendarView, type CalendarView } from './calendar-view.ts';

const CALENDAR_VIEW: MainViewSpec = {
  name: 'calendar',
  label: 'Calendar',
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
    | 'loadTasks'
    | 'showNotice'
    | 'showError'
  >;
  /** Takes a task the host saved into the window's task list. */
  takeTask(task: Task): void;
}

/**
 * The Calendar view in the main window: its sidebar row after Tasks, and
 * commands that open it on today or on a day, week or month.
 */
export function createCalendarSwitch({
  views,
  shell,
  takeTask,
}: CalendarSwitchOptions): CalendarView {
  const calendar = views.add(CALENDAR_VIEW, (root) =>
    createCalendarView({
      root,
      api: shell.api,
      tasks: () => shell.taskList,
      project: () => shell.selectedProject,
      openTask: (id) => shell.showTasks(id),
      takeTask,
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
  return calendar.view;
}
