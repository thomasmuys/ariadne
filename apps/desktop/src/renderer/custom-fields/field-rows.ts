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
  saved(field: CustomField, text: string): void;
  /** Field `id` was deleted. */
  deleted(id: string, text: string): void;
  /** A change was refused or failed. */
  failed(error: unknown): void;
}

/** Why a name was refused, as an error the dialog can show. */
const refusal = (error: { issues: readonly { message: string }[] }) =>
  new Error(error.issues[0]?.message ?? 'Give it a name.');

/** The choices of `field` as `customFields.update` takes them. */
const choiceList = (field: CustomField) =>
  field.choices.map(({ id, name }) => ({ id, name }));

/** A change to a field, worked out from its latest stored copy. */
type FieldChange = (latest: CustomField) => {
  name?: string;
  choices?: { id?: string; name: string }[];
};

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
  // Marks typing not saved yet, so a redraw waits for it.
  input.addEventListener('input', () => {
    input.dataset.typed = 'true';
  });
  const save = () => {
    delete input.dataset.typed;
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
      delete input.dataset.typed;
      input.value = value;
    }
  });
  return input;
}

/** Sends a change to field `id`; `text` says what happened. */
type FieldUpdates = (
  id: string,
  change: FieldChange,
  text: (updated: CustomField) => string,
) => void;

/**
 * Sends `change` to field `id` once its earlier updates are answered,
 * worked out from the field as stored then: a quick second edit never
 * sends a list that lacks the first.
 */
function createFieldUpdates(
  context: TasksContext,
  events: FieldRowEvents,
): FieldUpdates {
  /** Updates sent per field, one after another. */
  const queues = new Map<string, Promise<void>>();
  return (id, change, text) => {
    const send = async () => {
      const latest = context.fields.find((f) => f.id === id);
      if (!latest) return;
      try {
        const updated = await context.api.call('customFields.update', {
          id,
          ...change(latest),
        });
        events.saved(updated, text(updated));
      } catch (error) {
        events.failed(error);
      }
    };
    const next = (queues.get(id) ?? Promise.resolve()).then(send);
    queues.set(id, next);
  };
}

/** The field that adds a choice to `field` on Enter. */
function addChoice(
  field: CustomField,
  update: FieldUpdates,
  events: FieldRowEvents,
): HTMLInputElement {
  const input = el('input', {
    className: 'field-add-choice',
    maxLength: 40,
    placeholder: 'Add a choice and press Enter',
  });
  input.setAttribute('aria-label', `New choice for ${field.name}`);
  input.dataset.focusKey = `field:${field.id}:add-choice`;
  input.addEventListener('input', () => {
    if (input.value) input.dataset.typed = 'true';
    else delete input.dataset.typed;
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    const parsed = FieldChoiceName.safeParse(input.value);
    if (!parsed.success) return events.failed(refusal(parsed.error));
    input.value = '';
    delete input.dataset.typed;
    update(
      field.id,
      (latest) => ({
        choices: [...choiceList(latest), { name: parsed.data }],
      }),
      () => `${parsed.data} added to ${field.name}.`,
    );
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

  const update = createFieldUpdates(context, events);

  function choiceRow(field: CustomField, index: number): HTMLLIElement {
    const choice = field.choices[index];
    if (!choice) return el('li');
    const rename = nameInput(
      choice.name,
      `Choice ${index + 1} of ${field.name}`,
      (typed) => {
        const parsed = FieldChoiceName.safeParse(typed);
        if (!parsed.success) return events.failed(refusal(parsed.error));
        update(
          field.id,
          (latest) => ({
            choices: choiceList(latest).map((c) =>
              c.id === choice.id ? { id: c.id, name: parsed.data } : c,
            ),
          }),
          () => `Choice renamed to ${parsed.data}.`,
        );
      },
    );
    rename.dataset.focusKey = `field:${field.id}:choice:${choice.id}`;
    const remove = deleteButton(
      `${choice.name} from ${field.name}`,
      () =>
        update(
          field.id,
          (latest) => ({
            choices: choiceList(latest).filter((c) => c.id !== choice.id),
          }),
          () =>
            `${choice.name} removed; tasks that had it no longer have a ${field.name}.`,
        ),
      'Remove',
    );
    return el('li', { className: 'field-choice' }, rename, remove);
  }

  function fieldRow(field: CustomField): HTMLLIElement {
    const name = nameInput(field.name, `Name of ${field.name}`, (typed) => {
      const parsed = CustomFieldName.safeParse(typed);
      if (!parsed.success) return events.failed(refusal(parsed.error));
      update(
        field.id,
        () => ({ name: parsed.data }),
        (f) => `Renamed to ${f.name}.`,
      );
    });
    name.className = 'field-name';
    name.dataset.focusKey = `field:${field.id}:name`;
    const remove = deleteButton(field.name, () => {
      context.api.call('customFields.delete', { id: field.id }).then(
        () =>
          events.deleted(
            field.id,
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
        addChoice(field, update, events),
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
