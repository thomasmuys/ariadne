import { RunId, type AgentRun, type Project } from '@ariadne/contracts';
import type { RunsApi, RunsContext } from './parts/context.ts';
import { button, el } from '../dom.ts';
import type { MainViewSpec } from '../main-view.ts';
import { createNewRunForm, type NewRunDraft } from './parts/new-run-form.ts';
import { createRunListPane, type RunListPane } from './parts/run-list-pane.ts';
import { createRunPane, type RunPane } from './parts/run-pane.ts';
import { RunList } from './state/run-list.ts';
import { createViewHead } from '../view-head.ts';

export type { NewRunDraft } from './parts/new-run-form.ts';

export const RUN_KEY = 'ariadne:run';

/** The Agent runs view's sidebar row and root. */
export const RUNS_VIEW: MainViewSpec = {
  name: 'runs',
  label: 'Agent runs',
  title: 'Start and follow Claude Code and Codex runs in your project folders',
  region: 'Agent runs',
  className: 'view wide',
  needsHost: true,
};

export interface RunsViewOptions {
  root: HTMLElement;
  api: RunsApi;
  projects: () => readonly Project[];
  /** The project the sidebar shows, or undefined for all of them. */
  selectedProject: () => string | undefined;
  /** Opens the projects list, to link a folder. */
  editProjects: () => void;
  /** Opens Settings > Agents, where the queue's limit is set. */
  openQueueSettings: () => void;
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
  onNotice: (text: string) => void;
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
  /** Projects changed: redraws the new run form's choices. */
  projectsChanged(): void;
  setConnected(connected: boolean): void;
  /** After a reconnect: loads what happened while away. */
  catchUp(): Promise<void>;
}

/** The view's frame: its heading, New run, the list and the pane beside it. */
function layout(
  { root, improve }: Pick<RunsViewOptions, 'root' | 'improve'>,
  side: HTMLElement,
) {
  const newButton = el('button', {
    type: 'button',
    className: 'runs-new quiet small',
    textContent: 'New run',
  });
  const improveButton = improve
    ? [
        button('Improve Ariadne', improve, {
          className: 'runs-improve quiet small',
        }),
      ]
    : [];
  const head = createViewHead(...improveButton, newButton);
  const heading = head.title;
  heading.textContent = 'Agent runs';
  const pane = el('div', { className: 'runs-pane' });
  root.replaceChildren(
    head.element,
    el('div', { className: 'runs-columns' }, side, pane),
  );
  return { newButton, pane, heading };
}

function createContext(options: RunsViewOptions): RunsContext {
  // A stored id that is no longer valid would make main drop the watch list.
  const stored = localStorage.getItem(RUN_KEY);
  return {
    api: options.api,
    list: new RunList(),
    projects: options.projects,
    selectedProject: options.selectedProject,
    onNotice: options.onNotice,
    onError: options.onError,
    visible: false,
    connected: false,
    selected: RunId.safeParse(stored).success
      ? (stored ?? undefined)
      : undefined,
  };
}

/** Keeps the list and the run shown current as the host reports changes. */
function followRunEvents(
  context: RunsContext,
  runList: RunListPane,
  runPane: RunPane,
): void {
  context.api.onHostEvent((event) => {
    if (!context.visible) return;
    if (event.event === 'runs.changed') {
      const { run } = event.data;
      if (!context.list.put(run)) return;
      runList.render();
      if (run.id === context.selected)
        runPane.render(context.list.get(run.id) ?? run);
      return;
    }
    if (event.event === 'run.events' && event.data.runId === context.selected)
      runPane.pushed(event.data.events, event.data.files);
  });
}

/** Shows `id`, or the new run form for undefined, and remembers it. */
function chooseRun(
  context: RunsContext,
  runPane: RunPane,
  id: string | undefined,
): void {
  runPane.saveDraft();
  context.selected = id;
  if (id === undefined) localStorage.removeItem(RUN_KEY);
  else localStorage.setItem(RUN_KEY, id);
}

/**
 * Agent runs: a list of the project's runs beside the one chosen,
 * which streams its messages, tool calls and changed files as they happen.
 * The user replies, answers permission requests and stops a run from here,
 * and starts new runs in a project's folder.
 */
export function createRunsView(options: RunsViewOptions): RunsView {
  const { root, api } = options;
  const context = createContext(options);
  const runList = createRunListPane({ context, area: root, select, startNew });
  const runPane = createRunPane({
    context,
    openTask: options.openTask,
    taskOf: options.taskOf,
    openUrl: options.openUrl,
    listChanged: runList.render,
  });
  const form = createNewRunForm({
    context,
    editProjects: options.editProjects,
    openQueueSettings: options.openQueueSettings,
    started,
  });
  const { newButton, pane, heading } = layout(options, runList.element);

  const choose = (id: string | undefined) => chooseRun(context, runPane, id);
  function select(id: string | undefined): void {
    choose(id);
    runList.render();
    openSelected();
  }

  /** Shows the chosen run, or the new run form, and loads it. */
  function openSelected(): void {
    runPane.reset();
    const { selected, visible } = context;
    api.watchRuns(visible && selected ? [selected] : []);
    if (selected === undefined) {
      form.render();
      if (visible && context.connected) form.load();
      pane.replaceChildren(form.element);
      return;
    }
    runPane.open();
    pane.replaceChildren(runPane.element);
    if (visible) options.onShow?.(selected);
  }

  function started(run: AgentRun, queued: boolean): void {
    context.list.put(run);
    if (queued) {
      // Stay on the form: the next task can go in the queue right away.
      runList.render();
      options.onNotice('Added to the queue.');
    } else if (context.visible && context.selected === undefined) {
      select(run.id);
      runPane.focusReply();
    } else {
      runList.render();
    }
  }

  function startNew(): void {
    form.startOver();
    select(undefined);
    form.focus();
  }

  newButton.addEventListener('click', startNew);

  followRunEvents(context, runList, runPane);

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
      runList.cancel();
      runPane.cancel();
      form.cancel();
      runPane.saveDraft();
      api.watchRuns([]);
    },
    get visible() {
      return context.visible;
    },
    get shownRun() {
      return context.visible ? context.selected : undefined;
    },
    setProject() {
      if (!context.visible) return;
      runList.render();
      if (context.selected === undefined) form.render();
      void runList.load().catch(options.onError);
    },
    projectsChanged() {
      if (!context.visible) return;
      runList.render();
      form.projectsChanged();
    },
    setConnected(next) {
      context.connected = next;
      runPane.setConnected();
      form.setConnected();
      // Never offer a limit that was not loaded from the host.
      if (next && context.visible && context.selected === undefined)
        form.load();
      newButton.disabled = !next;
    },
    async catchUp() {
      if (!context.visible) return;
      await Promise.all([runList.load(), runPane.catchUp()]);
    },
  };
}
