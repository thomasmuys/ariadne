import {
  CUSTOM_FIELD_TYPES,
  CustomFieldName,
  FieldChoiceName,
  type CustomField,
  type CustomFieldType,
} from '@ariadne/contracts';
import { button, el, option } from '../dom.ts';
import { modalDialog, setOthersInert } from '../modal.ts';
import { fillSelect } from '../task-fields.ts';
import type { TasksContext } from '../tasks-context.ts';
import { FIELD_TYPE_LABELS } from './field-filters.ts';
import { createFieldRows } from './field-rows.ts';

export interface FieldsDialog {
  /** The view header's button that opens the dialog. */
  readonly opener: HTMLButtonElement;
  readonly element: HTMLElement;
  /** Draws the fields again after they changed, unless the user is in one. */
  render(): void;
  /** Closes the dialog, if open. */
  close(): void;
}

/** A labelled control in the new field form. */
const labelled = (text: string, control: HTMLElement) =>
  el('label', {}, el('span', { textContent: text }), control);

/** The message an error carries, for the dialog's problem line. */
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'Could not save it.';

/**
 * The custom fields of a project: its fields with their choices, changed in
 * place, and a form to add one. A modal dialog over the task view; it opens
 * on the project shown, or the first one.
 */
export function createFieldsDialog(context: TasksContext): FieldsDialog {
  const opener = button('Fields', () => open(), { className: 'quiet small' });
  opener.setAttribute('aria-haspopup', 'dialog');
  const { title, project, projectField, noProject, empty, problem, status } =
    dialogParts();
  const failed = (error: unknown) => {
    problem.textContent = messageOf(error);
  };
  const rows = createFieldRows(context, {
    saved: (field, text) => {
      context.fields = context.fields.map((f) =>
        f.id === field.id ? field : f,
      );
      tell(text);
    },
    deleted: (id, text) => {
      context.fields = context.fields.filter((f) => f.id !== id);
      tell(text);
    },
    failed,
  });
  const form = createNewFieldForm(context, {
    project: () => project.value,
    saved: (field) => {
      context.fields = [...context.fields, field];
      tell(`${field.name} added.`);
    },
    failed,
  });
  const main = el(
    'section',
    { className: 'fields-main' },
    title,
    projectField,
    noProject,
    empty,
    rows.element,
    form,
    problem,
    el(
      'div',
      { className: 'dialog-actions' },
      button('Done', () => close()),
    ),
  );
  const element = modalDialog(title.id, main, status);
  element.classList.add('fields-backdrop');
  element.firstElementChild?.classList.add('fields-dialog');

  /** Says what happened, and fetches the tasks the change touched. */
  function tell(text: string): void {
    problem.textContent = '';
    status.textContent = text;
    context.changes += 1;
    if (!element.hidden) draw();
    context.run(context.refresh());
  }

  const busy = holdRedraws(rows.element, () => {
    if (!element.hidden) draw();
  });

  /** Draws the fields; unless `force`, waits while a redraw would lose something. */
  function draw(force = false): void {
    if (!force && busy()) return;
    const projects = context.projects();
    const chosen = project.value;
    project.replaceChildren(
      ...projects.map((p) => option(`${p.icon} ${p.name}`.trim(), p.id)),
    );
    project.value = projects.some((p) => p.id === chosen)
      ? chosen
      : (projects[0]?.id ?? '');
    const has = projects.length > 0;
    noProject.hidden = has;
    projectField.hidden = !has;
    form.hidden = !has;
    const focus = document.activeElement as HTMLElement | null;
    const key = rows.element.contains(focus) ? focus?.dataset.focusKey : '';
    rows.render(project.value || undefined);
    empty.hidden = !has || rows.element.childElementCount > 0;
    if (key) context.focusKey(key);
    // A deleted field or removed choice took the focus with it.
    if (!element.hidden && !element.contains(document.activeElement)) {
      title.focus();
    }
  }

  project.addEventListener('change', () => {
    problem.textContent = '';
    draw(true);
  });
  function open(): void {
    project.value = context.project ?? '';
    problem.textContent = '';
    element.hidden = false;
    setOthersInert(element, true);
    draw(true);
    title.focus();
  }

  function close(): void {
    if (element.hidden) return;
    element.hidden = true;
    setOthersInert(element, false);
    opener.focus();
  }

  // A click beside the dialog or Escape closes it.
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
    opener,
    element,
    render: () => {
      if (!element.hidden) draw();
    },
    close,
  };
}

/**
 * Tells when a redraw of `rows` would lose something: typing not saved yet,
 * a Remove or Delete waiting for its second press, or a button being pressed
 * (leaving a field saves it on the way to the click). Calls `redraw` once
 * the user lets go or leaves a field, to draw what waited.
 */
function holdRedraws(rows: HTMLElement, redraw: () => void): () => boolean {
  let pressing = false;
  const later = () => setTimeout(redraw, 0);
  rows.addEventListener('focusout', later);
  rows.addEventListener('pointerdown', () => {
    pressing = true;
  });
  document.addEventListener('pointerup', () => {
    if (!pressing) return;
    pressing = false;
    later();
  });
  return () =>
    pressing ||
    rows.querySelector('[data-typed="true"], [data-armed="true"]') !== null;
}

/** The dialog's heading, project menu and lines of text. */
function dialogParts() {
  const title = el('h2', {
    className: 'dialog-title',
    id: 'fields-title',
    textContent: 'Custom fields',
    tabIndex: -1,
  });
  const project = el('select', { className: 'fields-project' });
  const problem = el('p', { className: 'fields-problem' });
  problem.setAttribute('role', 'alert');
  const status = el('p', { className: 'visually-hidden' });
  status.setAttribute('role', 'status');
  return {
    title,
    project,
    projectField: labelled('Project', project),
    noProject: el('p', {
      className: 'fields-empty',
      textContent: 'Custom fields belong to a project. Add a project first.',
    }),
    empty: el('p', {
      className: 'fields-empty',
      textContent: 'No fields yet. Add the first one below.',
    }),
    problem,
    status,
  };
}

/**
 * The form that adds a field to the chosen project: its name, type and, for
 * a choice field, its first choices separated by commas.
 */
function createNewFieldForm(
  context: TasksContext,
  {
    project,
    saved,
    failed,
  }: {
    project: () => string;
    saved: (field: CustomField) => void;
    failed: (error: unknown) => void;
  },
): HTMLFormElement {
  const name = el('input', { className: 'field-new-name', maxLength: 40 });
  name.required = true;
  const type = fillSelect(
    el('select', { className: 'field-new-type' }),
    CUSTOM_FIELD_TYPES,
    FIELD_TYPE_LABELS,
  );
  type.value = 'choice';
  const choices = el('input', {
    className: 'field-new-choices',
    placeholder: 'Unity, Godot',
  });
  const choicesField = labelled('Choices, separated by commas', choices);
  type.addEventListener('change', () => {
    choicesField.hidden = type.value !== 'choice';
  });
  const form = el(
    'form',
    { className: 'field-form' },
    el(
      'fieldset',
      { className: 'field-new' },
      el('legend', { textContent: 'New field' }),
      labelled('Name', name),
      labelled('Type', type),
      choicesField,
    ),
    el(
      'div',
      { className: 'dialog-actions' },
      el('button', {
        type: 'submit',
        className: 'primary',
        textContent: 'Add field',
      }),
    ),
  );
  let saving = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const parsedName = CustomFieldName.safeParse(name.value);
    if (!parsedName.success) {
      failed(new Error(parsedName.error.issues[0]?.message));
      return;
    }
    const kind = type.value as CustomFieldType;
    const names =
      kind === 'choice'
        ? choices.value
            .split(',')
            .map((text) => FieldChoiceName.safeParse(text))
            .flatMap((parsed) => (parsed.success ? [parsed.data] : []))
        : [];
    if (saving) return;
    saving = true;
    context.api
      .call('customFields.create', {
        projectId: project(),
        name: parsedName.data,
        type: kind,
        choices: names,
      })
      .then(
        (field) => {
          name.value = '';
          choices.value = '';
          saved(field);
          name.focus();
        },
        (error: unknown) => failed(error),
      )
      .finally(() => {
        saving = false;
      });
  });
  return form;
}
