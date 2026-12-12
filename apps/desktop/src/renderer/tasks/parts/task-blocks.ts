import {
  blockedTasks,
  blockRules,
  openBlockers,
  type Task,
} from '@ariadne/contracts';
import { el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import { createPicker } from '../../picker/picker.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { STATUS_LABELS } from '../task-moves.ts';
import type { TasksContext } from '../tasks-context.ts';
import { latestAnswerPer } from '../../latest-answer.ts';

/** Which side of a blocking link the open task is on. */
type Side = 'blockedBy' | 'blocks';

const SIDE_NAMES: Record<Side, string> = {
  blockedBy: 'Blocked by',
  blocks: 'Blocks',
};

/** A task's key and title, as one line. */
const named = (task: Task) => `${task.key} ${task.title || 'Untitled'}`;

/**
 * A small Blocked mark for a task whose blockers are not all done, naming
 * them for screen readers and in its tooltip; undefined when it is free.
 */
export function blockedMark(
  tasks: readonly Task[],
  task: Task,
): HTMLElement | undefined {
  const open = openBlockers(tasks, task);
  if (open.length === 0) return undefined;
  const words = `Blocked by ${open.map(named).join(', ')}`;
  const mark = el('span', { className: 'task-blocked', title: words });
  const shown = el('span', { textContent: 'Blocked' });
  shown.setAttribute('aria-hidden', 'true');
  mark.append(
    shown,
    el('span', { className: 'visually-hidden', textContent: words }),
  );
  return mark;
}

/**
 * The tasks that could go on `side` of `task`: those of its project (or
 * those in no project, for a task in none), with the ones the rules refuse
 * shown but not pickable, saying why in their text.
 */
export function blockChoices(
  tasks: readonly Task[],
  task: Task,
  side: Side,
): PickerChoice[] {
  const linked = new Set(
    side === 'blockedBy'
      ? task.blockedBy
      : blockedTasks(tasks, task.id).map((t) => t.id),
  );
  const rules = blockRules(tasks);
  return tasks
    .filter(
      (t) =>
        t.id !== task.id && t.projectId === task.projectId && !linked.has(t.id),
    )
    .map((t) => {
      const problem =
        side === 'blockedBy'
          ? rules.problem(t.id, task.id)
          : rules.problem(task.id, t.id);
      const text = named(t);
      // Screen readers skip a disabled option's title: the text says why.
      return problem
        ? { value: t.id, text: `${text} (${problem})`, disabled: true }
        : { value: t.id, text };
    });
}

export interface TaskBlocks {
  readonly element: HTMLElement;
  /** Draws the links of `task`, the open one. */
  render(task: Task): void;
}

/** One side's heading, list and add menu. */
function sideParts(side: Side) {
  const group = el('div', { className: 'task-blocks-side' });
  group.dataset.side = side;
  const name = el('h3', {
    id: `task-blocks-${side}`,
    textContent: SIDE_NAMES[side],
  });
  const list = el('ul');
  list.setAttribute('aria-labelledby', name.id);
  const add = createPicker({ className: 'field small task-blocks-add' });
  add.dataset.focusKey = `detail:${side}:add`;
  group.append(name, list, add);
  return { side, list, add, group };
}

/**
 * The open task's blocking links: the tasks that block it and those it
 * blocks, each with a button to open it and one to take the link off, and a
 * menu to add more.
 */
export function createTaskBlocks(context: TasksContext): TaskBlocks {
  const element = el('section', { className: 'task-blocks' });
  const heading = el('h2', {
    id: 'task-blocks-label',
    textContent: 'Blocking',
  });
  const sides = (['blockedBy', 'blocks'] as const).map(sideParts);
  element.append(heading, ...sides.map((s) => s.group));
  element.setAttribute('aria-labelledby', heading.id);
  /** The last link change sent for each blocked task, to skip older answers. */
  const sent = latestAnswerPer<string>();

  /** Adds or takes off the link between the open task and `other`. */
  function send(task: Task, side: Side, other: string, blocks: boolean): void {
    const link =
      side === 'blockedBy'
        ? { blockerId: other, blockedId: task.id }
        : { blockerId: task.id, blockedId: other };
    const otherKey = context.tasks.find((t) => t.id === other)?.key ?? 'it';
    const asked = sent.ask(link.blockedId);
    context.changes.drop();
    context.api.call('tasks.setBlock', { ...link, blocks }).then(
      (changed) => {
        // A newer change to the same task's blockers carries this one too.
        if (!asked.stale()) context.mergeFields(changed);
        context.announce(
          blocks
            ? side === 'blockedBy'
              ? `${otherKey} now blocks ${task.key}.`
              : `${task.key} now blocks ${otherKey}.`
            : `Removed the link to ${otherKey}.`,
        );
        // Keep the focus in the section once the row it was on is gone.
        if (!blocks) context.focusKey(`detail:${side}:add`);
      },
      (error: unknown) => {
        context.announce(`Could not change the links of ${task.key}.`);
        context.onError(error);
        context.run(context.refresh());
      },
    );
  }

  function row(task: Task, side: Side, other: Task): HTMLLIElement {
    const item = el('li');
    item.dataset.status = other.status;
    const open = el('button', {
      type: 'button',
      className: 'task-blocks-open',
    });
    open.dataset.focusKey = `detail:${side}:${other.id}:open`;
    open.append(
      el('span', { className: 'task-key', textContent: other.key }),
      el('span', { textContent: other.title || 'Untitled' }),
    );
    open.addEventListener('click', () =>
      context.run(context.openTask(other.id)),
    );
    const status = el('span', {
      className: 'task-blocks-status',
      textContent: STATUS_LABELS[other.status],
    });
    const remove = iconButton(
      'close',
      side === 'blockedBy'
        ? `Remove ${other.key} from what blocks ${task.key}`
        : `Remove ${other.key} from what ${task.key} blocks`,
    );
    remove.dataset.focusKey = `detail:${side}:${other.id}:remove`;
    remove.addEventListener('click', () => send(task, side, other.id, false));
    item.append(open, status, remove);
    return item;
  }

  for (const { side, add } of sides) {
    add.addEventListener('change', () => {
      const task = context.tasks.find((t) => t.id === context.openId);
      const other = add.value;
      add.value = '';
      if (task && other) send(task, side, other, true);
    });
  }

  function render(task: Task): void {
    const { tasks } = context;
    for (const { side, list, add } of sides) {
      const others =
        side === 'blockedBy'
          ? tasks.filter((t) => task.blockedBy.includes(t.id))
          : blockedTasks(tasks, task.id);
      list.replaceChildren(...others.map((other) => row(task, side, other)));
      list.hidden = others.length === 0;
      const choices = blockChoices(tasks, task, side);
      add.setChoices([
        {
          value: '',
          text:
            side === 'blockedBy'
              ? 'Add a task that blocks this one…'
              : 'Add a task this one blocks…',
        },
        ...choices,
      ]);
      add.value = '';
      add.disabled = choices.length === 0;
      add.setAttribute(
        'aria-label',
        side === 'blockedBy'
          ? `Add a task that blocks ${task.key}`
          : `Add a task ${task.key} blocks`,
      );
    }
  }

  return { element, render };
}
