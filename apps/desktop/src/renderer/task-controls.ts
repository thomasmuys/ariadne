import {
  parentOptions,
  placementProblem,
  progressOf,
  TASK_PRIORITIES,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import type { LabelPicker } from './label-picker.ts';
import {
  dueText,
  fillSelect,
  isOverdue,
  labelChip,
  PRIORITY_LABELS,
} from './task-fields.ts';
import { statusSelect } from './task-moves.ts';
import { grouped, scoped, type TasksContext } from './tasks-context.ts';

/** The controls a task shows in the list, on a card, in a table row and open. */
export interface TaskControls {
  /** Priority, due date and labels controls for a task. */
  fieldControls(
    task: Task,
    prefix: string,
  ): {
    priority: HTMLSelectElement;
    due: HTMLInputElement;
    labelButton: HTMLButtonElement;
  };
  /** A task's type (task or epic) and the epic or task it is in. */
  treeControls(
    task: Task,
    prefix: string,
    lazy?: boolean,
  ): { kind: HTMLSelectElement; parent: HTMLSelectElement };
  /** The project a task is in. */
  projectSelect(task: Task): HTMLSelectElement;
  /** Epic badge, parent chip and progress for a task. */
  treeBadges(task: Task, withParent?: boolean): HTMLElement[];
  /** A task's title, edited in place and stored when the field is left. */
  titleInput(task: Task): HTMLInputElement;
  /** A menu that moves a task to another status. */
  rowStatus(task: Task): HTMLSelectElement;
  /** Stores the title typed for `id`, if it differs from the stored one. */
  commitTitle(id: string): void;
}

export function createTaskControls(
  context: TasksContext,
  picker: LabelPicker,
): TaskControls {
  const { api } = context;
  /** Due dates typed but not stored yet, by task id. */
  const dueTyping = new Map<string, string>();
  const dueTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Stores the due date typed for `id`, if it is a whole new one. */
  function commitDue(id: string, final: boolean): void {
    clearTimeout(dueTimers.get(id));
    dueTimers.delete(id);
    const typed = dueTyping.get(id);
    const task = context.tasks.find((t) => t.id === id);
    if (typed === undefined || !task) return;
    // A year still being typed (0002, 0020...) is not a date anyone means.
    if (typed && !/^(19|2\d)\d\d-/.test(typed)) {
      // Left half-typed: the field goes back to the stored date.
      if (final) dueTyping.delete(id);
      return;
    }
    const dueDate = typed || null;
    if (dueDate === task.dueDate) {
      dueTyping.delete(id);
      return;
    }
    context.setFields(task, { dueDate }, () => {
      if (dueTyping.get(id) === typed) dueTyping.delete(id);
    });
  }

  function fieldControls(task: Task, prefix: string) {
    const today = context.today;
    const priority = fillSelect(
      document.createElement('select'),
      TASK_PRIORITIES,
      PRIORITY_LABELS,
    );
    priority.className = 'task-priority';
    priority.value = task.priority;
    priority.dataset.priority = task.priority;
    priority.dataset.focusKey = `${prefix}:priority`;
    priority.setAttribute('aria-label', `${task.key} priority`);
    priority.addEventListener('change', () => {
      priority.dataset.priority = priority.value;
      context.setFields(task, { priority: priority.value as TaskPriority });
    });

    const due = document.createElement('input');
    due.type = 'date';
    due.className = 'task-due';
    // An empty field shows its placeholder in a row only on hover or focus.
    const markEmpty = () => {
      due.dataset.empty = due.value ? 'false' : 'true';
    };
    due.value = dueTyping.get(task.id) ?? task.dueDate ?? '';
    markEmpty();
    due.dataset.focusKey = `${prefix}:due`;
    const when = task.dueDate ? dueText(task.dueDate, today()) : undefined;
    due.setAttribute(
      'aria-label',
      `${task.key} due date${when ? `, ${when}` : ''}${
        isOverdue(task, today()) ? ', overdue' : ''
      }`,
    );
    if (when) due.title = `Due ${when}`;
    if (isOverdue(task, today())) due.dataset.overdue = 'true';
    due.addEventListener('input', () => {
      dueTyping.set(task.id, due.value);
      markEmpty();
    });
    // A picked date also lands while the field keeps focus; typed digits
    // fire this on every valid step, so wait a moment for the next one.
    due.addEventListener('change', () => {
      dueTyping.set(task.id, due.value);
      clearTimeout(dueTimers.get(task.id));
      dueTimers.set(
        task.id,
        setTimeout(() => commitDue(task.id, false), 800),
      );
    });
    const leave = () => {
      dueTyping.set(task.id, due.value);
      commitDue(task.id, true);
      if (!dueTyping.has(task.id) && due.value !== (task.dueDate ?? '')) {
        due.value = task.dueDate ?? '';
      }
      markEmpty();
    };
    due.addEventListener('blur', () => {
      if (due.isConnected) leave();
    });
    due.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        leave();
      }
      if (event.key === 'Escape' && dueTyping.has(task.id)) {
        // The first Escape undoes the typing; the next one may go back.
        event.preventDefault();
        event.stopPropagation();
        clearTimeout(dueTimers.get(task.id));
        dueTyping.delete(task.id);
        due.value = task.dueDate ?? '';
        markEmpty();
      }
    });

    const byId = new Map(context.labels.map((label) => [label.id, label]));
    const own = task.labels
      .map((id) => byId.get(id))
      .filter((label): label is TaskLabel => label !== undefined);
    const labelButton = document.createElement('button');
    labelButton.type = 'button';
    labelButton.className = 'task-labels';
    labelButton.dataset.focusKey = `${prefix}:labels`;
    labelButton.setAttribute('aria-haspopup', 'dialog');
    labelButton.setAttribute(
      'aria-label',
      // Starts with the visible text, so voice control can say what it sees.
      own.length > 0
        ? `${own.map((l) => l.name).join(', ')}, labels of ${task.key}. Change labels`
        : `Label, add to ${task.key}`,
    );
    if (own.length > 0) labelButton.append(...own.map(labelChip));
    else {
      labelButton.textContent = '+ Label';
      labelButton.dataset.empty = 'true';
    }
    labelButton.addEventListener('click', () => {
      if (picker.openId === task.id) picker.close();
      else picker.open(task.id, labelButton);
    });
    return { priority, due, labelButton };
  }

  /**
   * The project a task is in. Moving one with a parent in another project
   * takes it out of that parent; a subtask follows its parent instead.
   */
  function projectSelect(task: Task): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'task-project-select';
    select.dataset.focusKey = 'detail:project';
    select.setAttribute('aria-label', `${task.key} project`);
    const options: [string, string][] = [
      ['', 'No project'],
      ...context
        .projects()
        .map((p): [string, string] => [
          p.id,
          `${p.icon ? `${p.icon} ` : ''}${p.name}`,
        ]),
    ];
    if (task.projectId && !options.some(([id]) => id === task.projectId)) {
      options.push([task.projectId, 'Project']);
    }
    select.replaceChildren(
      ...options.map(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        return option;
      }),
    );
    select.value = task.projectId ?? '';
    select.addEventListener('change', () =>
      context.setFields(task, { projectId: select.value || null }),
    );
    return select;
  }

  function treeControls(task: Task, prefix: string, lazy = false) {
    const { tasks } = context;
    const kind = document.createElement('select');
    kind.className = 'task-kind-select';
    kind.dataset.focusKey = `${prefix}:kind`;
    kind.setAttribute('aria-label', `${task.key} type`);
    for (const [value, text] of [
      ['task', 'Task'],
      ['epic', 'Epic'],
    ] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      // A kind the hierarchy refuses is shown but cannot be picked. An
      // epic leaves its parent, so only a task can be refused.
      const problem =
        value === task.kind
          ? undefined
          : placementProblem(tasks, task.id, {
              kind: value,
              parentId: value === 'epic' ? null : task.parentId,
            });
      if (problem) {
        option.disabled = true;
        option.title = problem;
      }
      kind.append(option);
    }
    kind.value = task.kind;
    kind.addEventListener('change', () => {
      const next = kind.value as TaskKind;
      // An epic sits at the top, so it leaves its parent.
      context.setFields(task, {
        kind: next,
        ...(next === 'epic' && task.parentId ? { parentId: null } : {}),
      });
    });

    const parent = document.createElement('select');
    parent.className = 'task-parent-select';
    parent.dataset.focusKey = `${prefix}:parent`;
    parent.setAttribute('aria-label', `${task.key} parent`);
    const none = document.createElement('option');
    none.value = '';
    none.textContent =
      task.kind === 'epic' ? 'None (epics stay at the top)' : 'None';
    const current = tasks.find((t) => t.id === task.parentId);
    const fill = (all: boolean) => {
      // Every option costs a check of the whole tree, so many rows list
      // only the current parent until the menu is used.
      const options = all
        ? parentOptions(scoped(context), task.id, task.kind)
        : [];
      if (current && !options.includes(current)) options.unshift(current);
      parent.replaceChildren(
        none,
        ...options.map((option) => {
          const element = document.createElement('option');
          element.value = option.id;
          element.textContent = `${option.kind === 'epic' ? 'Epic ' : ''}${option.key} ${option.title || 'Untitled'}`;
          return element;
        }),
      );
      parent.value = task.parentId ?? '';
    };
    fill(!lazy);
    if (lazy) {
      let filled = false;
      const fillAll = () => {
        if (filled) return;
        filled = true;
        fill(true);
      };
      parent.addEventListener('focus', fillAll);
      parent.addEventListener('pointerdown', fillAll);
    }
    parent.disabled = task.kind === 'epic';
    parent.addEventListener('change', () =>
      context.setFields(task, { parentId: parent.value || null }),
    );
    return { kind, parent };
  }

  /**
   * Small marks for a task in a list or on a card: Epic, the parent it sits
   * in (a button that opens it) and how many of its own tasks are done.
   */
  function treeBadges(task: Task, withParent = true): HTMLElement[] {
    const { tasks } = context;
    const marks: HTMLElement[] = [];
    if (task.kind === 'epic') {
      const badge = document.createElement('span');
      badge.className = 'task-kind';
      badge.textContent = 'Epic';
      marks.push(badge);
    }
    const parent = task.parentId
      ? tasks.find((t) => t.id === task.parentId)
      : undefined;
    // A grouped board already shows the epic as the row.
    if (parent && withParent && !(grouped(context) && parent.kind === 'epic')) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'task-parent';
      chip.dataset.kind = parent.kind;
      chip.dataset.focusKey = `${task.id}:parent`;
      chip.textContent = `${parent.key} ${parent.title || 'Untitled'}`;
      chip.title = `In ${parent.kind === 'epic' ? 'epic ' : ''}${parent.key}`;
      chip.setAttribute(
        'aria-label',
        `In ${parent.kind === 'epic' ? 'epic ' : ''}${parent.key} ${parent.title || 'Untitled'}. Open it`,
      );
      chip.addEventListener('click', () =>
        context.run(context.openTask(parent.id)),
      );
      marks.push(chip);
    }
    const { done, total } = progressOf(tasks, task.id);
    if (total > 0) marks.push(progressMark(done, total, task.kind));
    return marks;
  }

  function commitTitle(id: string): void {
    const title = context.typing.get(id);
    const task = context.tasks.find((t) => t.id === id);
    if (title === undefined || !task) return;
    if (title === task.title) {
      context.typing.delete(id);
      return;
    }
    context.run(
      api.call('tasks.rename', { id, title }).then((renamed) => {
        if (context.typing.get(id) === title) context.typing.delete(id);
        context.merge([renamed]);
        context.tasksChanged();
      }),
    );
  }

  function titleInput(task: Task): HTMLInputElement {
    const { typing } = context;
    const title = document.createElement('input');
    title.className = 'task-title';
    title.value = typing.get(task.id) ?? task.title;
    title.placeholder = 'Untitled';
    title.maxLength = 500;
    title.dataset.focusKey = `${task.id}:title`;
    title.setAttribute('aria-label', `${task.key} title`);
    title.addEventListener('input', () => typing.set(task.id, title.value));
    // Commit on blur, not change: a row redrawn while typing gets a new
    // input whose value was set in code, so change would never fire.
    title.addEventListener('blur', () => {
      if (!title.isConnected) return;
      typing.set(task.id, title.value);
      commitTitle(task.id);
    });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) title.blur();
      if (event.key === 'Escape') {
        typing.delete(task.id);
        title.value = task.title;
        title.blur();
      }
    });
    return title;
  }

  function rowStatus(task: Task): HTMLSelectElement {
    const status = statusSelect();
    status.className = 'task-status-select';
    status.value = task.status;
    status.dataset.focusKey = `${task.id}:status`;
    status.setAttribute('aria-label', `${task.key} status`);
    status.addEventListener('change', () =>
      context.move(task.id, status.value as TaskStatus),
    );
    return status;
  }

  return {
    fieldControls,
    treeControls,
    projectSelect,
    treeBadges,
    titleInput,
    rowStatus,
    commitTitle,
  };
}

/** `3/5` with a small bar, read out as "3 of 5 subtasks done". */
export function progressMark(
  done: number,
  total: number,
  kind: TaskKind,
): HTMLElement {
  const mark = document.createElement('span');
  mark.className = 'task-progress';
  if (done === total) mark.dataset.complete = 'true';
  const words = `${done} of ${total} ${kind === 'epic' ? 'tasks' : 'subtasks'} done`;
  mark.title = words;
  const bar = document.createElement('progress');
  bar.className = 'task-progress-bar';
  bar.max = total;
  bar.value = done;
  bar.setAttribute('aria-hidden', 'true');
  const count = document.createElement('span');
  count.textContent = `${done}/${total}`;
  count.setAttribute('aria-hidden', 'true');
  const spoken = document.createElement('span');
  spoken.className = 'visually-hidden';
  spoken.textContent = words;
  mark.append(bar, count, spoken);
  return mark;
}
