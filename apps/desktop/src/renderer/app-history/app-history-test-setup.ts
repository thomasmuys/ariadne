import { vi } from 'vitest';
import type { HistoryStep } from '../../app-history/channels.ts';
import { createCommandRegistry } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import { createAppHistory } from './app-history.ts';

export const settle = () => new Promise((resolve) => setTimeout(resolve));

/**
 * A main window in miniature: the shell's ways of going places change the
 * main area's `data-view` and the open page as the real ones do, a page
 * opening after a moment.
 */
export function setUp() {
  const main = document.createElement('main');
  document.body.replaceChildren(main);
  let switched = () => {};
  let fromMain: (step: HistoryStep) => void = () => {};
  const history: { taskShown?: (id: string | undefined) => void } = {};
  const shell = {
    api: {
      onHistoryStep: (listener: (step: HistoryStep) => void) => {
        fromMain = listener;
        return () => {};
      },
    },
    commands: createCommandRegistry(() => {}),
    connected: true,
    current: undefined as { id: string } | undefined,
    pagesById: new Map([
      ['a', {}],
      ['b', {}],
    ]),
    taskList: [{ id: 't1' }],
    tasksReady: true,
    projects: [{ id: 'p1' }, { id: 'p2' }],
    archivedProjects: [],
    selectedProject: undefined as string | undefined,
    leaveForPage: vi.fn((id: string) => {
      delete main.dataset.view;
      if (shell.current?.id === id) return;
      // As page sessions do: the old page closes at once, the new one is
      // told about while the open still counts.
      shell.current = undefined;
      setTimeout(() => {
        shell.current = { id };
        app.track();
      });
    }),
    showTasks: vi.fn((task?: string) => {
      history.taskShown?.(task);
      main.dataset.view = 'tasks';
    }),
    showView: vi.fn((name: string) => (main.dataset.view = name)),
  };
  const projects = {
    showProjects: vi.fn(() => (main.dataset.view = 'projects')),
    openHome: vi.fn((id: string) => {
      shell.selectedProject = id;
      main.dataset.view = 'project-home';
    }),
    showHome: vi.fn(() => (main.dataset.view = 'project-home')),
    onSwitch: (listener: () => void) => (switched = listener),
  };
  const app = createAppHistory({
    shell: shell as unknown as Shell,
    main,
    projects,
  });
  history.taskShown = app.taskShown;
  const go = async (step: HistoryStep) => {
    fromMain(step);
    await settle();
  };
  const where = () =>
    main.dataset.view ?? (shell.current ? `page ${shell.current.id}` : '');
  /** Chooses project `id` from the rail: its home follows. */
  const switchProject = (id: string) => {
    shell.selectedProject = id;
    switched();
  };
  return { main, shell, projects, app, go, where, switchProject };
}
