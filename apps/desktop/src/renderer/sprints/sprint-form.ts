import {
  sprintDatesProblem,
  SprintName,
  type Sprint,
} from '@ariadne/contracts';
import { createDatePicker } from '../date-picker/date-picker.ts';
import { button, el } from '../dom.ts';
import type { TasksContext } from '../tasks/tasks-context.ts';
import { nextSprintDraft } from './sprint-text.ts';

export interface SprintForm {
  readonly element: HTMLFormElement;
  /** Clears the form for the next sprint, with a name and days to start from. */
  reset(): void;
  /** Fills the form with `sprint`, to change its name or days. */
  edit(sprint: Sprint): void;
  /** The sprint being changed, or undefined while planning a new one. */
  readonly editing: string | undefined;
  focus(): void;
}

/** A labelled field in the form. */
function field(text: string, input: HTMLElement): HTMLLabelElement {
  return el('label', {}, el('span', { textContent: text }), input);
}

/** A sprint's first or last day, which it can't be without. */
function dayField(context: TasksContext, label: string, className: string) {
  return createDatePicker({
    className: `field ${className}`,
    label,
    clearable: false,
    placeholder: 'Pick a day',
    today: context.today,
  });
}

/**
 * The form that plans a new sprint or changes one: name, first and last
 * day. The host refuses what `sprintDatesProblem` refuses; the form says so
 * first. `onSaved` hears of each sprint stored.
 */
export function createSprintForm(
  context: TasksContext,
  onSaved: (sprint: Sprint, created: boolean) => void,
): SprintForm {
  const legend = el('legend');
  const name = el('input', {
    className: 'field sprint-name-field',
    maxLength: 60,
  });
  name.required = true;
  const start = dayField(context, 'Starts', 'sprint-start');
  const end = dayField(context, 'Ends', 'sprint-end');
  const problem = el('p', { className: 'sprint-problem' });
  problem.setAttribute('role', 'alert');
  const save = el('button', { type: 'submit', className: 'primary' });
  const cancel = button('Cancel', () => reset());
  const fields = el(
    'fieldset',
    { className: 'sprint-fields' },
    legend,
    field('Name', name),
    field('Starts', start),
    field('Ends', end),
  );
  const element = el(
    'form',
    { className: 'sprint-form' },
    fields,
    problem,
    el('div', { className: 'dialog-actions' }, cancel, save),
  );
  let editing: string | undefined;
  let saving = false;

  function show(values: Pick<Sprint, 'name' | 'startDate' | 'endDate'>) {
    name.value = values.name;
    start.value = values.startDate;
    end.value = values.endDate;
    problem.textContent = '';
  }

  function reset(): void {
    editing = undefined;
    legend.textContent = 'New sprint';
    save.textContent = 'Add sprint';
    cancel.hidden = true;
    show(nextSprintDraft(context.sprints, context.today()));
  }

  /** What to store, or why it can't be stored. */
  function read():
    | { ok: true; values: { name: string; startDate: string; endDate: string } }
    | { ok: false; why: string } {
    const parsed = SprintName.safeParse(name.value);
    if (!parsed.success) {
      return { ok: false, why: parsed.error.issues[0]?.message ?? 'Name it.' };
    }
    if (!start.value || !end.value) {
      return { ok: false, why: 'Give the sprint a first and a last day.' };
    }
    const values = {
      name: parsed.data,
      startDate: start.value,
      endDate: end.value,
    };
    const why = sprintDatesProblem(values);
    return why ? { ok: false, why } : { ok: true, values };
  }

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving) return;
    const result = read();
    if (!result.ok) {
      problem.textContent = result.why;
      return;
    }
    const id = editing;
    saving = true;
    const call = id
      ? context.api.call('sprints.update', { id, ...result.values })
      : context.api.call('sprints.create', result.values);
    call
      .then(
        (sprint) => {
          context.sprints = [
            ...context.sprints.filter((s) => s.id !== sprint.id),
            sprint,
          ];
          // Unless the user moved on to another sprint meanwhile.
          if (editing === id) reset();
          onSaved(sprint, id === undefined);
        },
        (error: unknown) => {
          problem.textContent =
            error instanceof Error ? error.message : 'Could not save it.';
        },
      )
      .finally(() => {
        saving = false;
      });
  });

  reset();
  return {
    element,
    reset,
    edit(sprint) {
      editing = sprint.id;
      legend.textContent = `Change ${sprint.name}`;
      save.textContent = 'Save sprint';
      cancel.hidden = false;
      show(sprint);
      name.focus();
    },
    get editing() {
      return editing;
    },
    focus: () => name.focus(),
  };
}
