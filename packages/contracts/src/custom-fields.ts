import { z } from 'zod';
import { ProjectId } from './projects.ts';

export const CustomFieldId = z.uuid();
export type CustomFieldId = z.infer<typeof CustomFieldId>;

export const FieldChoiceId = z.uuid();

/** What a custom field holds: free text, a number, one of its choices or a day. */
export const CUSTOM_FIELD_TYPES = ['text', 'number', 'choice', 'date'] as const;
export const CustomFieldType = z.enum(CUSTOM_FIELD_TYPES);
export type CustomFieldType = z.infer<typeof CustomFieldType>;

/**
 * A name on one line with no surrounding spaces, such as a field's, a
 * choice's or a property's; `empty` says what to do when there is none.
 */
export const oneLineName = (empty: string, max = 40) =>
  z
    .string()
    .transform((name) => name.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1, empty).max(max));

export const CustomFieldName = oneLineName('Give the field a name.');
export const FieldChoiceName = oneLineName('Give the choice a name.');

/** One option of a choice field. */
export const FieldChoice = z.object({ id: FieldChoiceId, name: z.string() });
export type FieldChoice = z.infer<typeof FieldChoice>;

/** Most custom fields one project can have. */
export const MAX_PROJECT_FIELDS = 30;
/** Most choices one choice field can offer. */
export const MAX_FIELD_CHOICES = 50;
/** Longest text a text field holds. */
export const MAX_FIELD_TEXT = 1000;

/**
 * A field of a project's own choosing that its tasks can fill in, such as
 * Engine with the choices Unity and Godot. Names are unique within a project,
 * ignoring case; so are a field's choices.
 */
export const CustomField = z.object({
  id: CustomFieldId,
  projectId: ProjectId,
  name: z.string(),
  type: CustomFieldType,
  /** A choice field's options, in order; empty for other types. */
  choices: z.array(FieldChoice),
});
export type CustomField = z.infer<typeof CustomField>;

/**
 * A task's value for a custom field: text, a number, a choice's id or a day
 * (`2026-12-31`). A task without a value has no entry.
 */
export const CustomFieldValue = z.union([
  z.string().max(MAX_FIELD_TEXT),
  z.number(),
]);
export type CustomFieldValue = z.infer<typeof CustomFieldValue>;

/** Values by field id. */
export const FieldValues = z.record(CustomFieldId, CustomFieldValue);
export type FieldValues = z.infer<typeof FieldValues>;

/** Why `value` cannot go in `field`, or undefined if it can. */
export function fieldValueProblem(
  field: Pick<CustomField, 'name' | 'type' | 'choices'>,
  value: CustomFieldValue,
): string | undefined {
  switch (field.type) {
    case 'text':
      if (typeof value !== 'string') return `${field.name} takes text.`;
      return value.length > MAX_FIELD_TEXT
        ? `${field.name} takes at most ${MAX_FIELD_TEXT} characters.`
        : undefined;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? undefined
        : `${field.name} takes a number.`;
    case 'choice':
      return field.choices.some((choice) => choice.id === value)
        ? undefined
        : `${field.name} has no such choice.`;
    case 'date':
      return typeof value === 'string' && z.iso.date().safeParse(value).success
        ? undefined
        : `${field.name} takes a day as YYYY-MM-DD.`;
  }
}

/** `value` as people read it: a choice's name, a number or the text as is. */
export function fieldValueText(
  field: Pick<CustomField, 'type' | 'choices'>,
  value: CustomFieldValue,
): string {
  if (field.type === 'choice') {
    return field.choices.find((choice) => choice.id === value)?.name ?? '';
  }
  return String(value);
}

/** A choice as `customFields.update` takes it: an id keeps an existing one. */
const ChoiceInput = z.object({
  id: FieldChoiceId.optional(),
  name: FieldChoiceName,
});

export const CustomFieldMethods = {
  /** Every custom field, by project, in each project's order. */
  'customFields.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(CustomField),
  },
  /** Adds a field at the end of a project's fields. */
  'customFields.create': {
    params: z.object({
      projectId: ProjectId,
      name: CustomFieldName,
      type: CustomFieldType,
      choices: z.array(FieldChoiceName).max(MAX_FIELD_CHOICES).default([]),
    }),
    result: CustomField,
  },
  /**
   * Renames a field or replaces a choice field's choices. A choice with an
   * id keeps it, so tasks keep it too; a choice left out is removed from
   * every task that had it.
   */
  'customFields.update': {
    params: z.object({
      id: CustomFieldId,
      name: CustomFieldName.optional(),
      choices: z.array(ChoiceInput).max(MAX_FIELD_CHOICES).optional(),
    }),
    result: CustomField,
  },
  /** Deletes a field and every task's value for it. */
  'customFields.delete': {
    params: z.object({ id: CustomFieldId }),
    result: z.object({ deleted: CustomFieldId }),
  },
} as const;
