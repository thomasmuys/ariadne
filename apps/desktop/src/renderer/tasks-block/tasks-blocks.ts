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
import {
  openInside,
  planMoveWithSubtasks,
  withChanged,
} from '../tasks/task-moves.ts';
import {
  createBlockView,
  type BlockData,
  type BlockView,
} from './block-view.ts';
import { latestAnswer, latestAnswerPer } from '../latest-answer.ts';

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
  /** Loads labels again, after a change elsewhere (labels change with tasks). */
  reloadLabels(): void;
}

/** A tick on its way to the host, shown meanwhile. */
interface Tick {
  status: TaskStatus;
  subtasks: SubtasksOnDone | undefined;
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
  /** Only the newest tick of each task settles it. */
  const tickSends = latestAnswerPer<string>();
  let labels: readonly TaskLabel[] = [];
  let labelsReady = false;
  const labelLists = latestAnswer();
  let labelsLoading = false;
  const question = subtasksQuestion();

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
    const asked = labelLists.ask();
    labelsLoading = true;
    let list: readonly TaskLabel[];
    try {
      list = await api.call('taskLabels.list');
    } finally {
      if (!asked.stale()) labelsLoading = false;
    }
    if (asked.stale()) return;
    labels = list;
    labelsReady = true;
    drawAll();
  }

  function send(task: Task, status: TaskStatus, subtasks?: SubtasksOnDone) {
    const asked = tickSends.ask(task.id);
    ticks.set(task.id, { status, subtasks });
    drawAll();
    const settle = () => {
      if (!asked.stale()) ticks.delete(task.id);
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
          // With the next copy of a task that repeats, if it made one.
          options.takeTasks(withChanged(options.tasks(), changed));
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
    question.ask(view, task, open.length, (choice) =>
      send(task, 'done', choice),
    );
  }

  const editor: TasksBlocks = {
    mount(dom, filter, setFilter) {
      question.attach();
      if (!labelsReady && !labelsLoading) options.run(loadLabels());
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
          question.closed(view);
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
    refresh: drawAll,
    reloadLabels() {
      if (views.size > 0) options.run(loadLabels());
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

/**
 * The question asked when a task with open subtasks is ticked off, shared
 * by the blocks of a window. It goes when the block that asked it does.
 */
function subtasksQuestion() {
  const confirm = createSubtasksConfirm();
  /** The question on screen and the block that asked it. */
  let asking: { view: BlockView } | undefined;
  return {
    attach() {
      if (!confirm.element.isConnected) document.body.append(confirm.element);
    },
    ask(
      view: BlockView,
      task: Task,
      open: number,
      answer: (choice: SubtasksOnDone) => void,
    ) {
      const question = { view };
      asking = question;
      void confirm
        .ask(
          task.key,
          task.title,
          open,
          task.kind === 'epic' ? 'task' : 'subtask',
        )
        .then((choice) => {
          // A newer question replaced this one: it was cancelled.
          if (asking !== question) return;
          asking = undefined;
          if (choice) answer(choice);
          // Back to the box, unless a newer question holds focus.
          if (!confirm.open) view.focus(`${task.id}:done`);
        });
    },
    closed(view: BlockView) {
      if (asking?.view === view) confirm.cancel();
    },
  };
}
