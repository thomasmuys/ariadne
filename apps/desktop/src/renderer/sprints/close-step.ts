import type { Sprint } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createPicker, type Picker } from '../picker/picker.ts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import {
  nextSprintDraft,
  sprintAfter,
  sprintDays,
  sprintProgress,
} from './sprint-text.ts';

/** The carry choice that plans a new sprint for the tasks left over. */
const NEW_SPRINT = 'new';

export interface CloseStep {
  readonly element: HTMLElement;
  /** Asks where the unfinished tasks of `sprint` go, then closes it. */
  show(sprint: Sprint): void;
  /** Leaves the step; an answer still on its way is then ignored. */
  cancel(): void;
}

/**
 * Closing a sprint: says how many of its tasks are not done and where they
 * go (the next sprint, a new one, or the backlog), then closes it.
 * `onDone` hears what happened, in words; `onCancel` goes back.
 */
export function createCloseStep(
  context: TasksContext,
  { onDone, onCancel }: { onDone(text: string): void; onCancel(): void },
): CloseStep {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'sprint-close-title',
    tabIndex: -1,
  });
  const message = el('p');
  const target = createPicker({ className: 'field sprint-carry' });
  const targetField = el(
    'label',
    { className: 'sprint-carry-field' },
    el('span', { textContent: 'Move them to' }),
    target,
  );
  const problem = el('p', { className: 'sprint-problem' });
  problem.setAttribute('role', 'alert');
  const confirm = button('Close sprint', () => void finish(), {
    className: 'primary',
  });
  const element = el(
    'section',
    { className: 'sprint-close' },
    title,
    message,
    targetField,
    problem,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Cancel', onCancel),
      confirm,
    ),
  );
  element.setAttribute('aria-labelledby', title.id);
  let closing: Sprint | undefined;
  let busy = false;

  /** The sprint the tasks go to, planning a new one if that was picked. */
  async function carryTo(): Promise<Sprint | null> {
    const value = target.value;
    if (targetField.hidden || value === '') return null;
    if (value !== NEW_SPRINT) {
      return context.sprints.find((sprint) => sprint.id === value) ?? null;
    }
    const sprint = await context.api.call(
      'sprints.create',
      nextSprintDraft(context.sprints, context.today()),
    );
    context.sprints = [...context.sprints, sprint];
    context.changes.drop();
    // A retry after a failed close reuses it instead of planning another.
    if (closing) fillTargets(target, context, closing);
    target.value = sprint.id;
    return sprint;
  }

  function setBusy(on: boolean): void {
    busy = on;
    confirm.textContent = on ? 'Closing…' : 'Close sprint';
    confirm.setAttribute('aria-disabled', String(on));
  }

  async function finish(): Promise<void> {
    const sprint = closing;
    if (!sprint || busy) return;
    setBusy(true);
    problem.textContent = '';
    try {
      const next = await carryTo();
      const { carried } = await context.api.call('sprints.close', {
        id: sprint.id,
        carryTo: next?.id ?? null,
      });
      // Left or closed meanwhile: the answer has nothing to come back to.
      if (!isClosing(sprint)) return;
      closing = undefined;
      const moved = carried === 1 ? '1 task' : `${carried} tasks`;
      onDone(
        carried === 0
          ? `${sprint.name} closed.`
          : `${sprint.name} closed; ${moved} moved to ${next ? next.name : 'the backlog'}.`,
      );
    } catch (error) {
      if (isClosing(sprint)) {
        problem.textContent =
          error instanceof Error ? error.message : 'Could not close it.';
      }
    } finally {
      setBusy(false);
    }
  }

  /** Read through a call: `closing` can change while a call is out. */
  function isClosing(sprint: Sprint): boolean {
    return closing === sprint;
  }

  return {
    element,
    cancel: () => {
      closing = undefined;
    },
    show(sprint) {
      closing = sprint;
      problem.textContent = '';
      title.textContent = `Close ${sprint.name}?`;
      const { done, total } = sprintProgress(context.tasks, sprint);
      const open = total - done;
      message.textContent = closeSummary(sprint, { done, total });
      targetField.hidden = open === 0;
      fillTargets(target, context, sprint);
      title.focus();
    },
  };
}

/** Where the tasks left over can go: open sprints, a new one, the backlog. */
function fillTargets(
  target: Picker,
  context: TasksContext,
  sprint: Sprint,
): void {
  const today = context.today();
  const others = context.sprints.filter(
    (s) => s.closedAt === null && s.id !== sprint.id,
  );
  const draft = nextSprintDraft(context.sprints, today);
  target.setChoices([
    ...others.map((s) => ({
      value: s.id,
      text: `${s.name} (${sprintDays(s, today)})`,
    })),
    {
      value: NEW_SPRINT,
      text: `A new sprint: ${draft.name} (${sprintDays(draft, today)})`,
    },
    { value: '', text: 'The backlog' },
  ]);
  target.value = sprintAfter(context.sprints, sprint)?.id ?? NEW_SPRINT;
}

/** What closing `sprint` does to its tasks, in a sentence or two. */
function closeSummary(
  sprint: Sprint,
  { done, total }: { done: number; total: number },
): string {
  const open = total - done;
  if (total === 0) return 'It has no tasks.';
  if (open === 0) return `All ${total} of its tasks are done.`;
  return `${open} of ${total} ${total === 1 ? 'task' : 'tasks'} ${open === 1 ? 'is' : 'are'} not done. Done tasks stay in ${sprint.name}.`;
}
