import { keyLabel } from '../commands/registry.ts';
import { isMac } from '../shell.ts';
import { outsideArchived } from '../archived-projects.ts';
import type { MainViewPlugin } from '../main-view.ts';
import { createUpcomingView } from './upcoming-view.ts';

const OPEN_KEY = 'shift+d';

/** The Upcoming view in the main window, with its sidebar row after Today. */
export const upcomingView: MainViewPlugin = {
  spec: {
    name: 'upcoming',
    label: 'Upcoming',
    icon: 'upcoming',
    key: OPEN_KEY,
    shortcut: keyLabel(OPEN_KEY, isMac()),
    title: 'See the next seven days of tasks and events, then what comes later',
    after: 'open-today',
    region: 'Upcoming',
    className: 'view',
    needsHost: true,
    keywords: ['next', 'week', 'seven days', 'due', 'soon', 'coming', 'plan'],
  },
  mount: (root, shell) =>
    createUpcomingView({
      root,
      api: shell.api,
      tasks: () => outsideArchived(shell.taskList, shell.archivedProjects),
      tasksReady: () => shell.tasksReady,
      project: () => shell.selectedProject,
      projects: () => shell.projects,
      openTask: (id) => shell.showTasks(id),
      openPage: (id) => shell.leaveForPage(id),
      takeTasks: (changed) => shell.takeTasks(changed),
      loadTasks: () => shell.loadTasks(),
      // Settings' own command, so this view needs only the shell.
      addCalendar: () => shell.commands.run('settings.calendars'),
      showNotice: shell.showNotice,
      onError: (error) => shell.showError(error),
    }),
};
