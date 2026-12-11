import {
  isRunLive,
  runPlan,
  type AgentRun,
  type RunEvent,
  type Task,
} from '@ariadne/contracts';
import { plural } from '../../plural.ts';
import { el } from '../../dom.ts';
import type { RunsContext } from '../parts/context.ts';
import { createPlanDialog } from './plan-dialog.ts';

/** Agent messages kept since the user's last one: the plan is near the end. */
const KEPT_MESSAGES = 50;

/** What the window lends the run view for tasks made from a plan. */
export interface PlanTaskLinks {
  /** Every task as the window last loaded it. */
  tasks(): readonly Task[];
  /** Takes tasks this window made: the host tells only other windows. */
  takeTasks(tasks: readonly Task[]): void;
  /** Loads every task again, after an undo. */
  reloadTasks(): Promise<unknown>;
  openTask(id: string): void;
}

export interface RunPlanTasks {
  /** Make tasks and the tasks made, at the end of the conversation. */
  readonly element: HTMLElement;
  readonly dialog: HTMLElement;
  /** Takes the run's newer events, oldest first, to find its plan. */
  heard(events: readonly RunEvent[]): void;
  /** Another run shows: forgets the plan and closes the dialog. */
  reset(): void;
  render(run: AgentRun): void;
  /** Tasks changed in the window: the list of tasks made follows. */
  tasksChanged(): void;
  /** Opens Make tasks for the run shown; false when it has no plan. */
  open(): boolean;
}

interface PlanTasksOptions {
  context: RunsContext;
  links: PlanTaskLinks | undefined;
}

/**
 * Whether the run waits for the user to approve its plan: Claude Code asks
 * to leave plan mode with the plan in hand, which can be made into tasks
 * already.
 */
const handsOverPlan = (run: AgentRun) =>
  run.status === 'waiting' &&
  run.pending.some((request) => request.tool === 'ExitPlanMode');

/** What a task made from the plan says beside its title. */
function taskState(task: Task): string {
  if (task.kind === 'epic') return 'Epic';
  return { todo: '', doing: 'In progress', done: 'Done' }[task.status];
}

function taskButton(task: Task, open: (id: string) => void): HTMLLIElement {
  const state = taskState(task);
  const button = el(
    'button',
    { type: 'button', className: 'run-plan-task' },
    el('span', { className: 'run-plan-key', textContent: task.key }),
    el('span', {
      className: 'run-plan-title',
      textContent: task.title || 'Untitled',
    }),
    state
      ? el('span', { className: 'run-plan-state', textContent: state })
      : '',
  );
  button.dataset['taskId'] = task.id;
  button.addEventListener('click', () => open(task.id));
  return el('li', {}, button);
}

/**
 * Make tasks for a run whose last message holds a plan, and the tasks made
 * from it, each opening in the task view. Shows nothing without the
 * window's tasks (`links`).
 */
export function createPlanTasks({
  context,
  links,
}: PlanTasksOptions): RunPlanTasks {
  const makeButton = el('button', {
    type: 'button',
    className: 'small',
    textContent: 'Make tasks…',
  });
  const makeHint = el('span', { className: 'hint' });
  const make = el('div', { className: 'run-plan-make' }, makeButton, makeHint);
  const heading = el('h3');
  const list = el('ul', { className: 'run-plan-tasks' });
  list.setAttribute('aria-label', 'Tasks made from this run');
  const element = el('section', { className: 'run-plan' }, make, heading, list);
  element.setAttribute('aria-label', 'Plan');
  /** The agent's messages since the user last wrote, oldest first. */
  let said: RunEvent[] = [];
  /** The plan's steps in `said`, worked out when it changes. */
  let steps: string[] = [];
  let shown: AgentRun | undefined;
  const dialog = createPlanDialog({ context, made });

  /** Whether the run shown has finished with a plan to make tasks of. */
  const canMake = (run: AgentRun | undefined): run is AgentRun =>
    !!links &&
    !!run &&
    (!isRunLive(run.status) || handsOverPlan(run)) &&
    run.status !== 'queued' &&
    steps.length > 0;

  function render(): void {
    const run = shown;
    make.hidden = !canMake(run);
    if (canMake(run)) {
      const count = steps.length;
      makeHint.textContent = `Turn the ${count === 1 ? 'step' : `${count} steps`} of this plan into tasks.`;
    }
    const made =
      run && links
        ? links.tasks().filter((task) => task.fromRun === run.id)
        : [];
    heading.hidden = made.length === 0;
    heading.textContent = `Tasks from this run (${made.length})`;
    const focused = list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset['taskId']
      : undefined;
    list.replaceChildren(
      ...made.map((task) => taskButton(task, (id) => links?.openTask(id))),
    );
    if (focused)
      list
        .querySelector<HTMLElement>(`[data-task-id="${CSS.escape(focused)}"]`)
        ?.focus();
    element.hidden = make.hidden && made.length === 0;
  }

  function made(tasks: Task[]): void {
    links?.takeTasks(tasks);
    render();
    const [first] = tasks;
    const epic = first?.kind === 'epic' ? first : undefined;
    const count = tasks.length - (epic ? 1 : 0);
    const text = `Made ${plural(count, 'task')}${epic ? ` in the epic ${epic.key}` : ''}.`;
    // One delete takes them all: the epic brings the tasks inside along.
    const ids = epic ? [epic.id] : tasks.map((task) => task.id);
    context.onNotice(text, {
      label: 'Undo',
      name: `Undo: ${text}`,
      run: () => void undo(ids, count),
    });
  }

  async function undo(ids: string[], count: number): Promise<void> {
    try {
      await context.api.call('tasks.deleteMany', { ids });
      context.onNotice(`Moved the ${plural(count, 'task')} to the trash.`);
    } catch (error) {
      context.onError(error);
    } finally {
      await links?.reloadTasks().catch(context.onError);
      render();
      // The Undo button went with the notice.
      if (document.activeElement === document.body && !make.hidden)
        makeButton.focus();
    }
  }

  makeButton.addEventListener('click', () => {
    if (canMake(shown)) dialog.open(shown, steps, makeButton);
  });

  return {
    element,
    dialog: dialog.element,
    heard(events) {
      for (const event of events) {
        if (event.kind === 'user') said = [];
        else if (
          event.kind === 'text' ||
          event.kind === 'result' ||
          event.kind === 'tool'
        )
          said.push(event);
      }
      if (said.length > KEPT_MESSAGES) said = said.slice(-KEPT_MESSAGES);
      steps = runPlan(said);
      render();
    },
    reset() {
      said = [];
      steps = [];
      shown = undefined;
      dialog.close();
      render();
    },
    render(run) {
      shown = run;
      render();
    },
    tasksChanged: render,
    open() {
      if (!canMake(shown)) return false;
      dialog.open(shown, steps, makeButton);
      return true;
    },
  };
}
