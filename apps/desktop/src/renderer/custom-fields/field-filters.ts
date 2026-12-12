import {
  type CustomField,
  type CustomFieldType,
  type CustomFieldValue,
  type Task,
} from '@ariadne/contracts';

// How custom fields filter and order tasks. Pure, so the list, board, table
// and filter bar agree.

export const FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: 'Text',
  number: 'Number',
  choice: 'Choice',
  date: 'Date',
};

/** The fields of the project shown, or of every project when none is. */
export function fieldsInScope(
  fields: readonly CustomField[],
  project: string | undefined,
): CustomField[] {
  return project === undefined
    ? [...fields]
    : fields.filter((field) => field.projectId === project);
}

/**
 * Task `task`'s value for `field` as the task views read it (#1162): text,
 * a number, a choice's id, or a date's first day. Stored values take a
 * database row's shapes; one the field can't show reads as none.
 */
export function fieldValueOf(
  task: Pick<Task, 'fieldValues'>,
  field: Pick<CustomField, 'id' | 'type'>,
): CustomFieldValue | undefined {
  const value = task.fieldValues[field.id];
  if (field.type === 'date') {
    return typeof value === 'object' && !Array.isArray(value)
      ? value.start.slice(0, 10)
      : undefined;
  }
  return typeof value === 'string' || typeof value === 'number'
    ? value
    : undefined;
}

/** A sort or column that orders by a custom field: `field:<id>`. */
export type FieldKey = `field:${string}`;

export const fieldKey = (id: string): FieldKey => `field:${id}`;

/** The field id in `key`, if it names one. */
export function fieldIdOf(key: string): string | undefined {
  return key.startsWith('field:') ? key.slice(6) : undefined;
}

/** The name of the field `key` names, as a sort or column shows it. */
export const fieldName = (key: FieldKey, fields: readonly CustomField[]) =>
  fields.find((f) => f.id === fieldIdOf(key))?.name ?? 'Field';

/** True for a stored `field:<id>` that could name a field. */
export const isFieldKey = (value: unknown): value is FieldKey =>
  typeof value === 'string' &&
  value.length <= 48 &&
  /^field:[0-9a-f-]{36}$/i.test(value);

/**
 * A value to order by: a choice's place in its field, a number, or text.
 * Undefined (no value, or a choice since removed) sorts last.
 */
export function sortValue(
  field: CustomField,
  value: CustomFieldValue | undefined,
): string | number | undefined {
  if (value === undefined) return undefined;
  if (field.type !== 'choice') return value;
  const at = field.choices.findIndex((choice) => choice.id === value);
  return at < 0 ? undefined : at;
}

/** Compares two sort values; numbers by size, text by letters. */
export function compareValues(a: string | number, b: string | number): number {
  return typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, {
        sensitivity: 'base',
        numeric: true,
      });
}

/**
 * Orders tasks by `field`, values first in ascending order and tasks
 * without one after; `tie` decides between equals.
 */
export function byField(
  field: CustomField,
  tie: (a: Task, b: Task) => number,
): (a: Task, b: Task) => number {
  return (a, b) => {
    const x = sortValue(field, fieldValueOf(a, field));
    const y = sortValue(field, fieldValueOf(b, field));
    if (x === undefined || y === undefined) {
      return x === y ? tie(a, b) : x === undefined ? 1 : -1;
    }
    return compareValues(x, y) || tie(a, b);
  };
}

/**
 * A field filter is `any`, or `<field id>:<what>` where what is `set`,
 * `empty` or a choice's id.
 */
export function matchesFieldFilter(task: Task, filter: string): boolean {
  if (filter === 'any') return true;
  const at = filter.indexOf(':');
  const fieldId = filter.slice(0, at);
  const what = filter.slice(at + 1);
  const value = task.fieldValues[fieldId];
  if (what === 'empty') return value === undefined;
  if (what === 'set') return value !== undefined;
  return value === what;
}

/** True for a stored field filter that could be one. */
export const isFieldFilter = (value: unknown): value is string =>
  typeof value === 'string' &&
  (value === 'any' || /^[0-9a-f-]{36}:(set|empty|[0-9a-f-]{36})$/i.test(value));

/**
 * The field filter's options for `fields`: per choice field, each choice
 * and "empty"; per other field, "set" and "empty".
 */
export function fieldFilterOptions(
  fields: readonly CustomField[],
): [string, string][] {
  return [
    ['any', 'Any field'],
    ...fields.flatMap((field): [string, string][] => {
      const values: [string, string][] =
        field.type === 'choice'
          ? field.choices.map((choice) => [
              `${field.id}:${choice.id}`,
              `${field.name}: ${choice.name}`,
            ])
          : [[`${field.id}:set`, `${field.name}: filled in`]];
      return [...values, [`${field.id}:empty`, `${field.name}: empty`]];
    }),
  ];
}
