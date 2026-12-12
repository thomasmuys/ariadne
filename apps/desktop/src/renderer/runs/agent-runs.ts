import type { Task } from '@ariadne/contracts';
import { followHost } from '../follow-host.ts';
import type { MainViews } from '../main-view.ts';
import { $, type Shell } from '../shell.ts';
import {
  createRunsView,
  RUNS_VIEW,
  type RunsTarget,
  type RunsView,
} from './runs-view.ts';
import { taskRunTarget } from './task-prompt.ts';
import type { InstructionsFollower } from '../project-instructions/follow-instructions.ts';
import type { ShowNotice } from '../notice.ts';
import type { ShownItems } from '../shortcuts.ts';
import { createWaitingBadge } from './waiting-badge.ts';

export interface AgentRunsOptions {
  shell: Shell;
  views: MainViews;
  editProjects: () => void;
  /** Opens a section of Settings, or a part of one (`assistant#…`). */
  openSettings: (target: string) => void;
  openTask: (id: string) => void;
  improve: () => void;
  /** Saves the open task's description, so a run from it gets the latest. */
  saveTasks: () => Promise<unknown>;
  onNotice: ShowNotice;
  /** Told each run the view shows, for Recent. */
  recent?: ShownItems;
  /** Each project's instructions, which runs compare with what they got. */
  instructions: InstructionsFollower;
  onError: (error: unknown) => void;
}

export interface AgentRuns {
  readonly view: RunsView;
  /** Shows Agent runs, on `target` when given; the page stays open behind. */
  show(target?: RunsTarget): void;
  /** Opens the new run form for a task; its description follows. */
  startFor(task: Task): void;
}

/**
 * Agent runs in the window: the view in the page's place, the count of runs
 * waiting for the user on its sidebar row, and runs opened from a
 * notification.
 */
export function createAgentRuns(options: AgentRunsOptions): AgentRuns {
  const { shell, onError, recent } = options;
  const { api } = shell;
  const runs = options.views.add<RunsTarget, RunsView>(
    RUNS_VIEW,
    (root) =>
      createRunsView({
        root,
        api,
        projects: () => shell.projects,
        archivedProjects: () => shell.archivedProjects,
        selectedProject: () => shell.selectedProject,
        editProjects: options.editProjects,
        openSettings: options.openSettings,
        openTask: options.openTask,
        taskOf: (id) => shell.taskList.find((task) => task.id === id),
        openUrl: (url) => void api.openWebLink(url).catch(onError),
        improve: options.improve,
        onShow: (id) => badge.seen(id),
        onShown: (id) => recent?.shown(id),
        planLinks: {
          tasks: () => shell.taskList,
          takeTasks: (tasks) => shell.takeTasks(tasks),
          reloadTasks: () => shell.loadTasks(),
          openTask: options.openTask,
        },
        toldLinks: {
          instructions: options.instructions,
          openVersion: shell.openVersion,
        },
        onNotice: options.onNotice,
        onError,
      }),
    { afterHide: () => recent?.hidden() },
  );
  const { view } = runs;
  const show = (target?: RunsTarget) => runs.show(target);
  shell.commands.add({
    id: 'runs.find',
    title: 'Find agent runs',
    keywords: ['search', 'filter', 'runs', 'agents'],
    enabled: () => shell.connected,
    run: () => {
      runs.show();
      view.focusFind();
    },
  });
  shell.commands.add({
    id: 'runs.makeTasks',
    title: 'Make tasks from the run’s plan',
    keywords: ['plan', 'steps', 'tasks', 'agent run'],
    enabled: () => shell.connected && view.shownRun !== undefined,
    run: () => {
      if (!view.makeTasks())
        options.onNotice('This run has no plan to make tasks of yet.');
    },
  });
  shell.commands.add({
    id: 'runs.whatItWasTold',
    title: 'Show what the run was told',
    keywords: [
      'instructions',
      'context',
      'AGENTS.md',
      'CLAUDE.md',
      'agent run',
    ],
    enabled: () => shell.connected && view.told() !== undefined,
    run: () => {
      const told = view.told();
      told?.togglePanel();
      told?.toggle.focus();
    },
  });
  shell.commands.add({
    id: 'runs.sendInstructions',
    title: 'Send the run the new instructions',
    keywords: ['instructions changed', 'update', 'agent run'],
    enabled: () => shell.connected && view.told() !== undefined,
    run: () => {
      if (!view.told()?.send())
        options.onNotice(
          'This run already has the project’s instructions as they are now.',
        );
    },
  });
  view.setConnected(shell.connected);
  const badge = createWaitingBadge({
    row: $(`#open-${RUNS_VIEW.name}`),
    api,
    shownRun: () => view.shownRun,
  });
  // A window opened for a notification hears of the run before the host.
  let pending: string | undefined;
  api.onOpenRun((id) => {
    if (shell.connected) show({ run: id });
    else pending = id;
  });
  followHost(api, {
    load: () => {
      const id = pending;
      pending = undefined;
      if (id) show({ run: id });
    },
  });

  return {
    view,
    show,
    startFor(task) {
      const target = taskRunTarget(task, () =>
        options
          .saveTasks()
          .then(() => api.call('tasks.markdown', { id: task.id })),
      );
      if (target) show(target);
    },
  };
}
