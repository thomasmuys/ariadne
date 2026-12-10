import type {
  Project,
  SubtasksOnDone,
  Task,
  TaskLabel,
  TaskStatus,
} from '@ariadne/contracts';
import type { TasksBlocks } from '@ariadne/editor';
import type { AriadneBridge } from '../../ipc.ts';
import { createSubtasksConfirm } from '../subtasks-confirm.ts';
import { openInside, planMoveWithSubtasks } from '../task-moves.ts';
import {
  createBlockView,
  type BlockData,
  type BlockView,
} from './block-view.ts';

export interface TasksBlocksOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Every task as last loaded. */
  tasks(): readonly Task[];
  /** False until tasks have loaded. */
  ready(): boolean;
  projects(): readonly Project[];
  /** The open page's project, which a new block starts with. */
  pageProject(): string | null;
  /** Takes a list that holds what a tick changed, over any on its way. */
  takeTasks(list: readonly Task[]): void;
  /** Loads every task again, after a tick the host refused. */
  loadTasks(): Promise<void>;
  openTask(id: string): void;
  run(work: Promise<unknown>): void;
  showError(error: unknown): void;
}

export interface TasksBlocksHandle {
  /** What page editors need to draw tasks blocks. */
  readonly editor: TasksBlocks;
  /** Draws every block again, after tasks changed. */
  refresh(): void;
}

/** A tick on its way to the host, shown meanwhile. */
interface Tick {
  status: TaskStatus;
  subtasks: SubtasksOnDone | undefined;
  sequence: number;
}

/**
 * Tasks blocks in the main window: every block on screen, the labels their
 * filters offer, and ticks, shown at once and kept over any older list
 * until the host answers.
 */
export function createTasksBlocks(
  options: TasksBlocksOptions,
): TasksBlocksHandle {
  const { api } = options;
  const views = new Set<BlockView>();
  const ticks = new Map<string, Tick>();
  let tickSequence = 0;
  let labels: readonly TaskLabel[] = [];
  let labelsReady = false;
  let labelsSequence = 0;
  const confirm = createSubtasksConfirm();
  /** The block whose tick the open question is about. */
  let asking: BlockView | undefined;

  const data: BlockData = {
    tasks: () => withTicks(options.tasks(), ticks),
    ready: options.ready,
    projects: options.projects,
    labels: () => labels,
    labelsReady: () => labelsReady,
  };

  function drawAll(): void {
    for (const view of views) view.draw();
  }

  async function loadLabels(): Promise<void> {
    const sequence = ++labelsSequence;
    const list = await api.call('taskLabels.list');
    if (sequence !== labelsSequence) return;
    labels = list;
    labelsReady = true;
    drawAll();
  }

  function send(task: Task, status: TaskStatus, subtasks?: SubtasksOnDone) {
    const sequence = ++tickSequence;
    ticks.set(task.id, { status, subtasks, sequence });
    drawAll();
    const settle = () => {
      if (ticks.get(task.id)?.sequence === sequence) ticks.delete(task.id);
    };
    const others = options
      .tasks()
      .filter((t) => t.status === status && t.id !== task.id);
    api
      .call('tasks.move', {
        id: task.id,
        status,
        index: others.length,
        ...(subtasks ? { subtasks } : {}),
      })
      .then(
        (changed) => {
          settle();
          const byId = new Map(changed.map((t) => [t.id, t]));
          options.takeTasks(options.tasks().map((t) => byId.get(t.id) ?? t));
        },
        (error: unknown) => {
          settle();
          drawAll();
          options.showError(error);
          options.run(options.loadTasks());
        },
      );
  }

  function tick(view: BlockView, task: Task, done: boolean): void {
    const open = done ? openInside(data.tasks(), task.id) : [];
    if (open.length === 0) {
      send(task, done ? 'done' : 'todo');
      return;
    }
    // The box goes back until the question is answered.
    view.draw();
    asking = view;
    void confirm
      .ask(
        task.key,
        task.title,
        open.length,
        task.kind === 'epic' ? 'task' : 'subtask',
      )
      .then((choice) => {
        if (asking === view) asking = undefined;
        if (choice) send(task, 'done', choice);
      });
  }

  const editor: TasksBlocks = {
    mount(dom, filter, setFilter) {
      if (!confirm.element.isConnected) document.body.append(confirm.element);
      if (!labelsReady && labelsSequence === 0) options.run(loadLabels());
      const view: BlockView = createBlockView({
        dom,
        filter,
        setFilter,
        data,
        tick: (task, done) => tick(view, task, done),
        open: options.openTask,
      });
      views.add(view);
      return {
        update: (next) => view.update(next),
        destroy: () => {
          views.delete(view);
          view.destroy();
          // Closing the page closes the question it asked.
          if (asking === view) confirm.cancel();
        },
      };
    },
    defaults: () => ({
      layout: 'list',
      project: options.pageProject() ?? 'any',
      status: 'open',
      label: 'any',
      epic: 'any',
    }),
  };

  return {
    editor,
    refresh() {
      if (views.size === 0) return;
      // Labels change with tasks (`tasks.changed`), so ask for them too.
      options.run(loadLabels());
      drawAll();
    },
  };
}

/** The tasks as they will be once the ticks on their way have landed. */
function withTicks(
  tasks: readonly Task[],
  ticks: ReadonlyMap<string, Tick>,
): readonly Task[] {
  let list = tasks;
  for (const [id, tick] of ticks) {
    list = planMoveWithSubtasks(
      list,
      id,
      tick.status,
      Number.MAX_SAFE_INTEGER,
      tick.subtasks,
    );
  }
  return list;
}
