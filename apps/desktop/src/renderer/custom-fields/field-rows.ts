import {
  FieldChoiceName,
  CustomFieldName,
  type CustomField,
} from '@ariadne/contracts';
import { deleteButton } from '../armed-button.ts';
import { el } from '../dom.ts';
import type { TasksContext } from '../tasks-context.ts';
import { FIELD_TYPE_LABELS } from './field-filters.ts';

/** What the rows report back to the dialog. */
export interface FieldRowEvents {
  /** A change was stored; `text` says what happened. */
  saved(field: CustomField | undefined, text: string): void;
  /** A change was refused or failed. */
  failed(error: unknown): void;
}

/** Why a name was refused, as an error the dialog can show. */
const refusal = (error: { issues: readonly { message: string }[] }) =>
  new Error(error.issues[0]?.message ?? 'Give it a name.');

/** The choices of `field` as `customFields.update` takes them. */
const choiceList = (field: CustomField) =>
  field.choices.map(({ id, name }) => ({ id, name }));

/**
 * A one-line name field that saves `onSave(name)` when left or on Enter,
 * if it changed. Escape puts the stored name back.
 */
function nameInput(
  value: string,
  label: string,
  onSave: (name: string) => void,
): HTMLInputElement {
  const input = el('input', { value, maxLength: 40 });
  input.setAttribute('aria-label', label);
  const save = () => {
    if (input.value.trim() !== value) onSave(input.value);
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      save();
    }
    if (event.key === 'Escape' && input.value !== value) {
      event.preventDefault();
      event.stopPropagation();
      input.value = value;
    }
  });
  return input;
}

/**
 * The custom fields of one project, each with its name, type and Delete,
 * and for a choice field its choices: renamed in place, removed, or added.
 */
export function createFieldRows(
  context: TasksContext,
  events: FieldRowEvents,
): { element: HTMLUListElement; render(projectId: string | undefined): void } {
  const element = el('ul', { className: 'field-list' });

  function update(
    field: CustomField,
    change: { name?: string; choices?: { id?: string; name: string }[] },
    text: (updated: CustomField) => string,
  ): void {
    context.api.call('customFields.update', { id: field.id, ...change }).then(
      (updated) => events.saved(updated, text(updated)),
      (error: unknown) => events.failed(error),
    );
  }

  function choiceRow(field: CustomField, index: number): HTMLLIElement {
    const choice = field.choices[index];
    if (!choice) return el('li');
    const rename = nameInput(
      choice.name,
      `Choice ${index + 1} of ${field.name}`,
      (typed) => {
        const parsed = FieldChoiceName.safeParse(typed);
        if (!parsed.success) return events.failed(refusal(parsed.error));
        const choices = choiceList(field);
        choices[index] = { id: choice.id, name: parsed.data };
        update(field, { choices }, () => `Choice renamed to ${parsed.data}.`);
      },
    );
    rename.dataset.focusKey = `field:${field.id}:choice:${choice.id}`;
    const remove = deleteButton(
      `${choice.name} from ${field.name}`,
      () =>
        update(
          field,
          { choices: choiceList(field).filter((c) => c.id !== choice.id) },
          () =>
            `${choice.name} removed; tasks that had it no longer have a ${field.name}.`,
        ),
      'Remove',
    );
    return el('li', { className: 'field-choice' }, rename, remove);
  }

  function addChoice(field: CustomField): HTMLInputElement {
    const input = el('input', {
      className: 'field-add-choice',
      maxLength: 40,
      placeholder: 'Add a choice and press Enter',
    });
    input.setAttribute('aria-label', `New choice for ${field.name}`);
    input.dataset.focusKey = `field:${field.id}:add-choice`;
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      const parsed = FieldChoiceName.safeParse(input.value);
      if (!parsed.success) return events.failed(refusal(parsed.error));
      input.value = '';
      update(
        field,
        { choices: [...choiceList(field), { name: parsed.data }] },
        () => `${parsed.data} added to ${field.name}.`,
      );
    });
    return input;
  }

  function fieldRow(field: CustomField): HTMLLIElement {
    const name = nameInput(field.name, `Name of ${field.name}`, (typed) => {
      const parsed = CustomFieldName.safeParse(typed);
      if (!parsed.success) return events.failed(refusal(parsed.error));
      update(field, { name: parsed.data }, (f) => `Renamed to ${f.name}.`);
    });
    name.className = 'field-name';
    name.dataset.focusKey = `field:${field.id}:name`;
    const remove = deleteButton(field.name, () => {
      context.api.call('customFields.delete', { id: field.id }).then(
        () =>
          events.saved(
            undefined,
            `${field.name} deleted, with every task's value for it.`,
          ),
        (error: unknown) => events.failed(error),
      );
    });
    const head = el(
      'div',
      { className: 'field-head' },
      name,
      el('span', {
        className: 'field-type',
        textContent: FIELD_TYPE_LABELS[field.type],
      }),
      remove,
    );
    const item = el('li', { className: 'field-row' }, head);
    item.dataset.field = field.id;
    if (field.type === 'choice') {
      item.append(
        el(
          'ul',
          { className: 'field-choices' },
          ...field.choices.map((_, index) => choiceRow(field, index)),
        ),
        addChoice(field),
      );
    }
    return item;
  }

  return {
    element,
    render(projectId) {
      element.replaceChildren(
        ...context.fields
          .filter((field) => field.projectId === projectId)
          .map(fieldRow),
      );
    },
  };
}
