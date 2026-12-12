import { RunId, type AgentRun, type Project } from '@ariadne/contracts';
import type { RunsApi, RunsContext } from './parts/context.ts';
import { button, el } from '../dom.ts';
import type { ShowNotice } from '../notice.ts';
import type { MainViewSpec } from '../main-view.ts';
import { createNewRunForm, type NewRunDraft } from './parts/new-run-form.ts';
import { createRunListPane, type RunListPane } from './parts/run-list-pane.ts';
import { createRunPane, type RunPane } from './parts/run-pane.ts';
import type { RunTold, RunToldLinks } from './parts/run-told.ts';
import {
  createSchedulesPane,
  type SchedulesPane,
} from './parts/schedules-pane.ts';
import { onConnectionNames } from '../connection-names.ts';
import { RunList } from './state/run-list.ts';
import { createSavedPrompts } from './parts/saved-prompts.ts';
import { createViewHead } from '../view-head.ts';
import { onFindKey } from '../find-key.ts';
import type { PlanTaskLinks } from './plan/plan-tasks.ts';

export const RUN_KEY = 'ariadne:run';

/** The Agent runs view's sidebar row and root. */
export const RUNS_VIEW: MainViewSpec = {
  name: 'runs',
  label: 'Agent runs',
  icon: 'agents',
  title: 'Start and follow Claude Code and Codex runs in your project folders',
  region: 'Agent runs',
  className: 'view wide',
  needsHost: true,
};

export interface RunsViewOptions {
  root: HTMLElement;
  api: RunsApi;
  projects: () => readonly Project[];
  /** Archived projects; All projects leaves their runs out. */
  archivedProjects?: () => readonly Project[];
  /** The project the sidebar shows, or undefined for all of them. */
  selectedProject: () => string | undefined;
  /** Opens the projects list, to link a folder. */
  editProjects: () => void;
  /**
   * Opens a section of Settings, such as `agents` where the queue's limit
   * is set, or a connection's row.
   */
  openSettings: (target: string) => void;
  /** Opens a run's task in the task view. */
  openTask?: (id: string) => void;
  /** A task's key and title, if the window knows the task. */
  taskOf?: (id: string) => { key: string; title: string } | undefined;
  /** Opens a web address, such as a pull request, in the browser. */
  openUrl?: (url: string) => void;
  /** Opens Improve Ariadne; left out, the view offers no such button. */
  improve?: () => void;
  /** The view opened run `id`, so the user has seen it. */
  onShow?: (id: string) => void;
  /** The view shows run `id`, or no run (the new run form, schedules). */
  onShown?: (id: string | undefined) => void;
  /** The window's tasks, for Make tasks; left out, runs offer none. */
  planLinks?: PlanTaskLinks;
  /** For What it was told; left out, runs show none. */
  toldLinks?: RunToldLinks;
  onNotice: ShowNotice;
  onError: (error: unknown) => void;
}

/** What the view opens on: a run, or the new run form filled in. */
export type RunsTarget = { run: string } | { start: NewRunDraft };

export interface RunsView {
  /** Shows the view: on `target` when given, else where the user left it. */
  show(target?: RunsTarget): Promise<void>;
  hide(): void;
  readonly visible: boolean;
  /** The run shown now, if the view shows one. */
  readonly shownRun: string | undefined;
  /** Shows the runs of another project, or of all. */
  setProject(): void;
  /** Projects changed: redraws the new run form's and filters' choices. */
  projectsChanged(): void;
  /** Puts the keyboard in the Find runs box of the view shown. */
  focusFind(): void;
  setConnected(connected: boolean): void;
  /** After a reconnect: loads what happened while away. */
  catchUp(): Promise<void>;
  /** Opens Make tasks for the run shown; false when it has no plan. */
  makeTasks(): boolean;
  /** Tasks changed: the tasks made from the run shown follow. */
  dataChanged(): void;
  /** What it was told for the run shown, while one shows. */
  told(): RunTold | undefined;
}

/** The view's frame: its heading, New run, the list and the pane beside it. */
function layout(
  { root, improve }: Pick<RunsViewOptions, 'root' | 'improve'>,
  side: HTMLElement,
  dialogs: readonly HTMLElement[],
) {
  const newButton = el('button', {
    type: 'button',
    className: 'runs-new quiet small',
    textContent: 'New run',
  });
  const schedulesButton = el('button', {
    type: 'button',
    className: 'runs-schedules quiet small',
    textContent: 'Schedules',
  });
  const improveButton = improve
    ? [
        button('Improve Ariadne', improve, {
          className: 'runs-improve quiet small',
        }),
      ]
    : [];
  const head = createViewHead(...improveButton, schedulesButton, newButton);
  const heading = head.title;
  heading.textContent = 'Agent runs';
  const pane = el('div', { className: 'runs-pane' });
  root.replaceChildren(
    head.element,
    el('div', { className: 'runs-columns' }, side, pane),
    ...dialogs,
  );
  return { newButton, schedulesButton, pane, heading };
}

function createContext(options: RunsViewOptions): RunsContext {
  // A stored id that is no longer valid would make main drop the watch list.
  const stored = localStorage.getItem(RUN_KEY);
  const context = {
    api: options.api,
    list: new RunList(),
    projects: options.projects,
    archivedProjects: options.archivedProjects ?? (() => []),
    selectedProject: options.selectedProject,
    onNotice: options.onNotice,
    onError: options.onError,
    visible: false,
    connected: false,
    selected: RunId.safeParse(stored).success
      ? (stored ?? undefined)
      : undefined,
    schedules: false,
  };
  // Same object, not a copy: the prompts read `connected` live from it.
  return Object.assign(context, { prompts: createSavedPrompts(context) });
}

/** Keeps the list and the run shown current as the host reports changes. */
function followRunEvents(
  context: RunsContext,
  runList: RunListPane,
  runPane: RunPane,
  schedulesPane: SchedulesPane,
): void {
  // Runs and schedules name their agent by its connection.
  onConnectionNames(() => {
    if (!context.visible) return;
    runList.filtering.choicesChanged();
    const shown = context.selected && context.list.get(context.selected);
    if (shown) runPane.render(shown);
    if (context.schedules) schedulesPane.load();
  });
  context.api.onHostEvent((event) => {
    if (!context.visible) return;
    if (event.event === 'schedules.changed') {
      if (context.schedules) schedulesPane.load();
      return;
    }
    if (event.event === 'prompts.changed') {
      context.prompts.load();
      return;
    }
    if (event.event === 'runs.changed') {
      const { run } = event.data;
      if (!context.list.put(run)) return;
      runList.render();
      runList.filtering.runChanged();
      if (run.id === context.selected)
        runPane.render(context.list.get(run.id) ?? run);
      // The other run of the pair shown: Compare and Keep follow it.
      else if (context.list.get(context.selected ?? '')?.pairedWith === run.id)
        runPane.renderShown();
      return;
    }
    if (event.event === 'runComments.changed') {
      runPane.commentsChanged(event.data.runId);
      return;
    }
    if (event.event === 'run.events' && event.data.runId === context.selected) {
      runPane.pushed(event.data.events, event.data.files);
      // New words of the agent's may match what is typed.
      runList.filtering.runChanged();
    }
  });
}

/** Shows `id`, or the new run form for undefined, and remembers it. */
function chooseRun(
  context: RunsContext,
  runPane: RunPane,
  id: string | undefined,
): void {
  runPane.saveDraft();
  context.schedules = false;
  context.selected = id;
  if (id === undefined) localStorage.removeItem(RUN_KEY);
  else localStorage.setItem(RUN_KEY, id);
}

/** The view's parts: the run list, a run, the new run form and schedules. */
function createPanes(
  options: RunsViewOptions,
  context: RunsContext,
  actions: {
    select(id: string | undefined): void;
    startNew(): void;
    started(run: AgentRun, queued: boolean): void;
  },
) {
  const { select, startNew, started } = actions;
  const runList = createRunListPane({
    context,
    area: options.root,
    select,
    startNew,
    loaded: () => runPane.renderShown(),
  });
  const runPane = createRunPane({
    context,
    openTask: options.openTask,
    taskOf: options.taskOf,
    openUrl: options.openUrl,
    openSettings: options.openSettings,
    planLinks: options.planLinks,
    toldLinks: options.toldLinks,
    listChanged: runList.render,
  });
  const form = createNewRunForm({
    context,
    editProjects: options.editProjects,
    openSettings: options.openSettings,
    started,
  });
  const schedulesPane = createSchedulesPane({
    context,
    area: options.root,
    openRun: select,
  });
  onFindKey(
    () => context.visible,
    () => runList.filtering.focus(),
  );
  return { runList, runPane, form, schedulesPane };
}

/** Shows the chosen run, the new run form or the schedules, and loads it. */
function showSelected(
  {
    context,
    pane,
    onShow,
    onShown,
  }: {
    context: RunsContext;
    pane: HTMLElement;
  } & Pick<RunsViewOptions, 'onShow' | 'onShown'>,
  { runPane, form, schedulesPane }: ReturnType<typeof createPanes>,
): void {
  const { api, selected, visible } = context;
  runPane.reset();
  if (visible) onShown?.(context.schedules ? undefined : selected);
  if (context.schedules) {
    api.watchRuns([]);
    pane.replaceChildren(schedulesPane.element);
    schedulesPane.open();
    return;
  }
  api.watchRuns(visible && selected ? [selected] : []);
  if (selected === undefined) {
    form.render();
    if (visible && context.connected) form.load();
    pane.replaceChildren(form.element);
    return;
  }
  runPane.open();
  pane.replaceChildren(runPane.element);
  if (visible) onShow?.(selected);
}

/**
 * A run the form started: a queued one stays on the form, so the next task
 * can go in the queue right away; one that started at once shows.
 */
function showStarted(
  {
    context,
    runList,
    runPane,
    select,
    onNotice,
  }: Pick<ReturnType<typeof createPanes>, 'runList' | 'runPane'> & {
    context: RunsContext;
    select(id: string): void;
    onNotice: ShowNotice;
  },
  run: AgentRun,
  queued: boolean,
): void {
  context.list.put(run);
  if (queued) {
    runList.render();
    onNotice(`Added ${run.pairedWith ? 'both runs ' : ''}to the queue.`);
  } else if (
    context.visible &&
    context.selected === undefined &&
    !context.schedules
  ) {
    select(run.id);
    runPane.focusReply();
  } else {
    runList.render();
  }
}

/** The view is left: cancels what its parts have on their way. */
function leave(
  context: RunsContext,
  { runList, runPane, form, schedulesPane }: ReturnType<typeof createPanes>,
): void {
  runList.cancel();
  runPane.cancel();
  form.cancel();
  schedulesPane.cancel();
  context.prompts.cancel();
  runPane.saveDraft();
  context.api.watchRuns([]);
}

/**
 * Agent runs: a list of the project's runs beside the one chosen,
 * which streams its messages, tool calls and changed files as they happen.
 * The user replies, answers permission requests and stops a run from here,
 * and starts new runs in a project's folder.
 */
export function createRunsView(options: RunsViewOptions): RunsView {
  const { root } = options;
  const context = createContext(options);
  const panes = createPanes(options, context, { select, startNew, started });
  const { runList, runPane, form, schedulesPane } = panes;
  const { newButton, schedulesButton, pane, heading } = layout(
    options,
    runList.element,
    [...context.prompts.elements, ...runPane.dialogs],
  );

  const choose = (id: string | undefined) => chooseRun(context, runPane, id);
  function select(id: string | undefined): void {
    choose(id);
    runList.render();
    openSelected();
  }

  const openSelected = () => {
    schedulesButton.setAttribute('aria-pressed', String(context.schedules));
    showSelected({ ...options, context, pane }, panes);
  };

  function started(run: AgentRun, queued: boolean): void {
    showStarted(
      { ...panes, context, select, onNotice: options.onNotice },
      run,
      queued,
    );
  }

  function startNew(): void {
    form.startOver();
    select(undefined);
    form.focus();
  }

  newButton.addEventListener('click', startNew);
  schedulesButton.addEventListener('click', () => {
    choose(undefined);
    context.schedules = true;
    runList.render();
    openSelected();
  });

  followRunEvents(context, runList, runPane, schedulesPane);

  return {
    async show(target) {
      if (context.visible && !target) return;
      if (target && 'start' in target) {
        choose(undefined);
        form.fill(target.start);
      } else if (target && RunId.safeParse(target.run).success) {
        choose(target.run);
      }
      if (context.visible) {
        runList.render();
      } else {
        context.visible = true;
        root.hidden = false;
        runPane.follow();
        if (context.connected) context.prompts.load();
      }
      openSelected();
      if (target && 'start' in target) form.focus();
      else heading.focus();
      await runList.load();
    },
    hide() {
      if (!context.visible) return;
      context.visible = false;
      root.hidden = true;
      leave(context, panes);
    },
    focusFind: () => runList.filtering.focus(),
    get visible() {
      return context.visible;
    },
    get shownRun() {
      return context.visible ? context.selected : undefined;
    },
    setProject() {
      if (!context.visible) return;
      runList.filtering.choicesChanged();
      if (context.selected === undefined) form.render();
      void runList.load().catch(options.onError);
    },
    projectsChanged() {
      if (!context.visible) return;
      runList.filtering.choicesChanged();
      form.projectsChanged();
      schedulesPane.projectsChanged();
    },
    setConnected(next) {
      context.connected = next;
      runPane.setConnected();
      form.setConnected();
      // Never offer a limit that was not loaded from the host.
      if (
        next &&
        context.visible &&
        context.selected === undefined &&
        !context.schedules
      )
        form.load();
      newButton.disabled = !next;
      schedulesPane.setConnected();
      if (next && context.visible && context.schedules) schedulesPane.load();
      if (next && context.visible) context.prompts.load();
    },
    async catchUp() {
      if (!context.visible) return;
      await Promise.all([runList.load(), runPane.catchUp()]);
    },
    makeTasks: () => context.visible && runPane.makeTasks(),
    told: () =>
      context.visible && context.selected !== undefined
        ? runPane.told
        : undefined,
    dataChanged: () => runPane.tasksChanged(),
  };
}
