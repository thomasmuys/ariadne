import type { AgentRun, Task } from '@ariadne/contracts';
import { plural } from '../../plural.ts';
import { button, el } from '../../dom.ts';
import { errorText } from '../../error-text.ts';
import { latestAnswer } from '../../latest-answer.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import type { RunsContext } from '../parts/context.ts';

/** Longest task title the host takes (`TaskTitle`). */
const MAX_TITLE_CHARS = 500;

export interface PlanDialog {
  readonly element: HTMLElement;
  /** Shows a row for each step of `run`'s plan, all ticked. */
  open(run: AgentRun, steps: readonly string[], opener: HTMLElement): void;
  /** Closes it, if open, and drops a make on its way. */
  close(): void;
}

interface PlanDialogOptions {
  context: Pick<RunsContext, 'api' | 'projects' | 'archivedProjects'> & {
    readonly connected: boolean;
  };
  /** The host made `tasks`, the epic first. */
  made(tasks: Task[]): void;
}

/** One step's row: whether to make it, and its title. */
interface StepRow {
  readonly element: HTMLLIElement;
  readonly tick: HTMLInputElement;
  readonly title: HTMLInputElement;
}

/** The name of `run`'s project as the dialog says it, or none. */
function projectName(
  context: PlanDialogOptions['context'],
  run: AgentRun,
): string | undefined {
  if (run.projectId === null) return undefined;
  return [...context.projects(), ...context.archivedProjects()].find(
    (project) => project.id === run.projectId,
  )?.name;
}

function stepRow(step: string, index: number, changed: () => void): StepRow {
  const tick = el('input', { type: 'checkbox', checked: true });
  tick.setAttribute('aria-label', `Make a task of step ${index + 1}`);
  const title = el('input', {
    className: 'field small plan-step-title',
    value: step,
    maxLength: MAX_TITLE_CHARS,
  });
  title.setAttribute('aria-label', `Title of step ${index + 1}`);
  tick.addEventListener('change', () => {
    title.disabled = !tick.checked;
    changed();
  });
  const element = el('li', { className: 'plan-step' }, tick, title);
  return { element, tick, title };
}

/**
 * Make tasks: a preview of the plan's steps, one task each, with their
 * titles to edit and untick, made in the run's project, maybe inside a new
 * epic.
 */
export function createPlanDialog({
  context,
  made,
}: PlanDialogOptions): PlanDialog {
  const parts = layout(() => close());
  const { form, intro, list, epicTick, epicTitle, problem, makeButton } = parts;
  const element = modalDialog(parts.title.id, form);
  let rows: StepRow[] = [];
  let run: AgentRun | undefined;
  let opener: HTMLElement | undefined;
  /** Each open and close drops it, so a late answer is ignored. */
  const openings = latestAnswer();
  let making = false;

  const ticked = () => rows.filter((row) => row.tick.checked);

  /** Names the tasks Make makes, and offers it while there are any. */
  function showMake(): void {
    const count = ticked().length;
    makeButton.textContent = `Make ${plural(count, 'task')}`;
    makeButton.disabled = count === 0 || making;
    epicTitle.disabled = !epicTick.checked;
  }

  /** The user ticked or unticked something: what was wrong may be gone. */
  function changed(): void {
    problem.textContent = '';
    showMake();
  }

  function close(): void {
    openings.drop();
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    if (opener?.isConnected) opener.focus();
  }

  /** The titles to make, or undefined after saying what is missing. */
  function wanted(): { titles: string[]; epic: string | null } | undefined {
    const empty = ticked().find((row) => !row.title.value.trim());
    if (empty) {
      problem.textContent = 'Give each task a title, or untick it.';
      empty.title.focus();
      return undefined;
    }
    const epic = epicTick.checked ? epicTitle.value.trim() : null;
    if (epic === '') {
      problem.textContent = 'Give the epic a title.';
      epicTitle.focus();
      return undefined;
    }
    return { titles: ticked().map((row) => row.title.value.trim()), epic };
  }

  async function make(): Promise<void> {
    const shown = run;
    const asked = wanted();
    if (!shown || !asked || making || asked.titles.length === 0) return;
    if (!context.connected) {
      problem.textContent = 'Ariadne is not connected. Try again in a moment.';
      return;
    }
    const mine = openings.last();
    making = true;
    makeButton.disabled = true;
    makeButton.textContent = 'Making tasks…';
    try {
      const { tasks } = await context.api.call('runs.makeTasks', {
        id: shown.id,
        ...asked,
      });
      // The tasks exist now, even if the dialog closed meanwhile: they
      // still need taking and an Undo.
      if (!mine.stale()) close();
      made(tasks);
    } catch (error) {
      if (!mine.stale()) problem.textContent = errorText(error);
    } finally {
      making = false;
      if (!mine.stale()) showMake();
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void make();
  });
  epicTick.addEventListener('change', () => {
    changed();
    if (epicTick.checked) epicTitle.focus();
  });
  element.addEventListener('click', (event) => {
    if (event.target === element) close();
  });
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  return {
    element,
    open(next, steps, from) {
      openings.drop();
      run = next;
      opener = from;
      rows = steps.map((step, index) => stepRow(step, index, changed));
      list.replaceChildren(...rows.map((row) => row.element));
      const project = projectName(context, next);
      intro.textContent = `One task for each step of the plan, ${
        project ? `in ${project}` : 'in no project'
      }. Untick the steps you don’t want.`;
      epicTick.checked = false;
      epicTitle.value = next.title;
      changed();
      element.hidden = false;
      setOthersInert(element, true);
      rows[0]?.title.focus();
    },
    close,
  };
}

/** The dialog's form, made once. */
function layout(cancel: () => void) {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'plan-tasks-title',
    textContent: 'Make tasks',
  });
  const intro = el('p', { className: 'hint' });
  const list = el('ol', { className: 'plan-steps' });
  list.setAttribute('aria-label', 'Steps of the plan');
  const epicTick = el('input', { type: 'checkbox', id: 'plan-epic' });
  const epicTitle = el('input', {
    className: 'field small plan-epic-title',
    maxLength: MAX_TITLE_CHARS,
  });
  epicTitle.setAttribute('aria-label', 'Title of the epic');
  const problem = el('p', { className: 'plan-problem' });
  problem.setAttribute('role', 'alert');
  const makeButton = el('button', { type: 'submit', className: 'primary' });
  const form = el(
    'form',
    { className: 'plan-tasks' },
    title,
    intro,
    list,
    el(
      'div',
      { className: 'plan-epic' },
      epicTick,
      el('label', {
        htmlFor: 'plan-epic',
        textContent: 'Put them in a new epic',
      }),
      epicTitle,
    ),
    problem,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Cancel', cancel),
      makeButton,
    ),
  );
  return { title, form, intro, list, epicTick, epicTitle, problem, makeButton };
}
