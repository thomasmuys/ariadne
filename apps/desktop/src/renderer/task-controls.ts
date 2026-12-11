import {
  parentOptions,
  placementProblem,
  progressOf,
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Task,
  type TaskKind,
  type TaskLabel,
  type TaskPriority,
  type TaskStatus,
} from '@ariadne/contracts';
import {
  createFieldInputs,
  type FieldInputs,
} from './custom-fields/field-input.ts';
import type { LabelPicker } from './label-picker.ts';
import { projectLabel } from './archived-projects.ts';
import {
  dueText,
  isOverdue,
  labelChip,
  PRIORITY_LABELS,
} from './task-fields.ts';
import { blockedMark } from './task-blocks.ts';
import { repeatMark } from './task-repeat.ts';
import { STATUS_LABELS } from './task-moves.ts';
import {
  findTask,
  grouped,
  scoped,
  type TasksContext,
} from './tasks-context.ts';
import { el } from './dom.ts';
import { labelled, type PickerChoice } from './picker/choices.ts';
import { createPicker, type Picker } from './picker/picker.ts';
import { keepOnOneLine } from './view-head.ts';

/** The controls a task shows in the list, on a card, in a table row and open. */
export interface TaskControls {
  /** Priority, due date and labels controls for a task. */
  fieldControls(
    task: Task,
    prefix: string,
  ): {
    priority: Picker;
    due: HTMLInputElement;
    labelButton: HTMLButtonElement;
  };
  /** A task's type (task or epic) and the epic or task it is in. */
  treeControls(
    task: Task,
    prefix: string,
    lazy?: boolean,
  ): { kind: Picker; parent: Picker };
  /** The project a task is in. */
  projectPicker(task: Task): Picker;
  /** A task's value for one of its project's custom fields. */
  fieldInput: FieldInputs;
  /** Epic badge, parent chip and progress for a task. */
  treeBadges(task: Task, withParent?: boolean): HTMLElement[];
  /** A task's title, edited in place and stored when the field is left. */
  titleInput(task: Task): HTMLTextAreaElement;
  /** A menu that moves a task to another status. */
  rowStatus(task: Task): Picker;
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
    const priority = createPicker({
      className: 'task-priority',
      choices: labelled(TASK_PRIORITIES, PRIORITY_LABELS),
      value: task.priority,
    });
    priority.dataset.priority = task.priority;
    // "No priority" is an empty field: a card shows it on hover or focus.
    const markPriorityEmpty = () => {
      priority.dataset.empty = priority.value === 'none' ? 'true' : 'false';
    };
    markPriorityEmpty();
    priority.dataset.focusKey = `${prefix}:priority`;
    priority.setAttribute('aria-label', `${task.key} priority`);
    priority.addEventListener('change', () => {
      priority.dataset.priority = priority.value;
      markPriorityEmpty();
      context.setFields(task, { priority: priority.value as TaskPriority });
    });

    const due = el('input', { type: 'date' });
    due.className = 'task-due';
    // An empty field shows in a row or card only on hover or focus.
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
    const labelButton = el('button', {
      type: 'button',
      className: 'task-labels',
    });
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
  function projectPicker(task: Task): Picker {
    const select = createPicker({ className: 'task-project-select' });
    select.dataset.focusKey = 'detail:project';
    select.setAttribute('aria-label', `${task.key} project`);
    const choices: PickerChoice[] = [
      { value: '', text: 'No project' },
      ...context.projects().map((p) => ({
        value: p.id,
        text: `${p.icon ? `${p.icon} ` : ''}${p.name}`,
      })),
    ];
    if (task.projectId && !choices.some((c) => c.value === task.projectId)) {
      // An archived project, which can't be picked for another task.
      const archived = context
        .archivedProjects()
        .find((p) => p.id === task.projectId);
      const text = archived ? projectLabel(archived) : 'Project';
      choices.push({ value: task.projectId, text });
    }
    select.setChoices(choices);
    select.value = task.projectId ?? '';
    select.addEventListener('change', () =>
      context.setFields(task, { projectId: select.value || null }),
    );
    return select;
  }

  function treeControls(task: Task, prefix: string, lazy = false) {
    const { tasks } = context;
    /**
     * The two kinds; with `checked`, one the hierarchy refuses is shown but
     * cannot be picked. An epic leaves its parent, so only a task can be
     * refused.
     */
    const kinds = (checked: boolean) =>
      (
        [
          ['task', 'Task'],
          ['epic', 'Epic'],
        ] as const
      ).map(([value, text]): PickerChoice => {
        const problem =
          !checked || value === task.kind
            ? undefined
            : placementProblem(tasks, task.id, {
                kind: value,
                parentId: value === 'epic' ? null : task.parentId,
              });
        return problem
          ? { value, text, disabled: true, title: problem }
          : { value, text };
      });
    const kind = createPicker({
      className: 'task-kind-select',
      choices: kinds(!lazy),
      value: task.kind,
    });
    kind.dataset.focusKey = `${prefix}:kind`;
    kind.setAttribute('aria-label', `${task.key} type`);
    kind.addEventListener('change', () => {
      const next = kind.value as TaskKind;
      // An epic sits at the top, so it leaves its parent.
      context.setFields(task, {
        kind: next,
        ...(next === 'epic' && task.parentId ? { parentId: null } : {}),
      });
    });

    const parent = createPicker({ className: 'task-parent-select' });
    parent.dataset.focusKey = `${prefix}:parent`;
    parent.setAttribute('aria-label', `${task.key} parent`);
    const none: PickerChoice = {
      value: '',
      text: task.kind === 'epic' ? 'None (epics stay at the top)' : 'None',
    };
    const current = findTask(tasks, task.parentId);
    const fill = (all: boolean) => {
      // Every option costs a check of the whole tree, so many rows list
      // only the current parent until the menu is used.
      const options = all
        ? parentOptions(scoped(context), task.id, task.kind)
        : [];
      if (current && !options.includes(current)) options.unshift(current);
      parent.setChoices([
        none,
        ...options.map((t) => ({
          value: t.id,
          text: `${t.kind === 'epic' ? 'Epic ' : ''}${t.key} ${t.title || 'Untitled'}`,
        })),
      ]);
      parent.value = task.parentId ?? '';
    };
    fill(!lazy);
    if (lazy) {
      // The kind's check reads the whole tree too (#799): once, when used.
      once(kind, () => kind.setChoices(kinds(true)));
      once(parent, () => fill(true));
    }
    parent.disabled = task.kind === 'epic';
    parent.addEventListener('change', () =>
      context.setFields(task, { parentId: parent.value || null }),
    );
    return { kind, parent };
  }

  /**
   * Small marks for a task in a list or on a card: Epic, the parent it sits
   * in (a button that opens it), how many of its own tasks are done,
   * Blocked while a task that blocks it is not done, and a repeat icon.
   */
  function treeBadges(task: Task, withParent = true): HTMLElement[] {
    const { tasks } = context;
    const marks: HTMLElement[] = [];
    if (task.kind === 'epic') {
      const badge = el('span', { className: 'task-kind', textContent: 'Epic' });
      marks.push(badge);
    }
    const parent = findTask(tasks, task.parentId);
    // A grouped board already shows the epic as the row.
    if (parent && withParent && !(grouped(context) && parent.kind === 'epic')) {
      const chip = el('button', { type: 'button', className: 'task-parent' });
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
    const blocked = blockedMark(tasks, task);
    if (blocked) marks.push(blocked);
    const repeats = repeatMark(task);
    if (repeats) marks.push(repeats);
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

  function titleInput(task: Task): HTMLTextAreaElement {
    const { typing } = context;
    // A textarea, so a long title wraps instead of being cut short.
    const title = el('textarea');
    title.className = 'task-title';
    keepOnOneLine(title);
    title.value = typing.get(task.id) ?? task.title;
    title.placeholder = 'Untitled';
    title.maxLength = 500;
    title.dataset.focusKey = `${task.id}:title`;
    title.setAttribute('aria-label', `${task.key} title`);
    title.addEventListener('input', () => typing.set(task.id, title.value));
    // Commit on blur, not change: a row redrawn while typing gets a new
    // field whose value was set in code, so change would never fire.
    title.addEventListener('blur', () => {
      if (!title.isConnected) return;
      typing.set(task.id, title.value);
      commitTitle(task.id);
    });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        title.blur();
      }
      if (event.key === 'Escape') {
        typing.delete(task.id);
        title.value = task.title;
        title.blur();
      }
    });
    return title;
  }

  function rowStatus(task: Task): Picker {
    const status = statusPicker('task-status-select');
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
    projectPicker,
    fieldInput: createFieldInputs(context),
    treeBadges,
    titleInput,
    rowStatus,
    commitTitle,
  };
}

/** A menu of the statuses, with `className` after `picker`. */
export function statusPicker(className: string): Picker {
  return createPicker({
    className,
    choices: labelled(TASK_STATUSES, STATUS_LABELS),
  });
}

/** `3/5` with a small bar, read out as "3 of 5 subtasks done". */
export function progressMark(
  done: number,
  total: number,
  kind: TaskKind,
): HTMLElement {
  const mark = el('span', { className: 'task-progress' });
  if (done === total) mark.dataset.complete = 'true';
  const words = `${done} of ${total} ${kind === 'epic' ? 'tasks' : 'subtasks'} done`;
  mark.title = words;
  const bar = el('progress');
  bar.className = 'task-progress-bar';
  bar.max = total;
  bar.value = done;
  bar.setAttribute('aria-hidden', 'true');
  const count = el('span', { textContent: `${done}/${total}` });
  count.setAttribute('aria-hidden', 'true');
  const spoken = el('span', {
    className: 'visually-hidden',
    textContent: words,
  });
  mark.append(bar, count, spoken);
  return mark;
}

/** Runs `fill` the first time `picker` is focused or pressed. */
function once(picker: Picker, fill: () => void): void {
  let filled = false;
  const fillOnce = () => {
    if (filled) return;
    filled = true;
    fill();
  };
  picker.addEventListener('focus', fillOnce);
  picker.addEventListener('pointerdown', fillOnce);
}
