import {
  isEmptyValue,
  TITLE_FIELD,
  type DatabaseRow,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';

/**
 * What a filter, sort or calculation reads: one of the database's
 * properties, or the row's title, which reads as text.
 */
export type Field = Pick<Property, 'id' | 'name' | 'type' | 'options'>;

const TITLE: Field = {
  id: TITLE_FIELD,
  name: 'Title',
  type: 'text',
  options: {},
};

/** The field `ref` (a property's id, or `title`) names, if the database has it. */
export function fieldOf(
  properties: readonly Property[],
  ref: string,
): Field | undefined {
  if (ref === TITLE_FIELD) return TITLE;
  const property = properties.find((p) => p.id === ref);
  return property && asRead(property);
}

/**
 * `property` as filters, sorts, groups and totals read it: a rollup
 * (#1140) or a formula (#913) as the number, date, words or tick its
 * values are, words while that is not known.
 */
export function asRead(property: Field): Field {
  if (property.type === 'formula') {
    const type = property.options.formula?.result?.type ?? 'text';
    const { numberFormat, currency } = property.options;
    const format =
      type === 'number'
        ? {
            ...(numberFormat ? { numberFormat } : {}),
            ...(currency ? { currency } : {}),
          }
        : {};
    return { id: property.id, name: property.name, type, options: format };
  }
  if (property.type !== 'rollup') return property;
  const { type = 'text', ...format } = property.options.rollup?.result ?? {};
  return { id: property.id, name: property.name, type, options: format };
}

/**
 * What `row` holds for `field`, or undefined when it holds nothing (no
 * value, no text, no option, an unticked box). Ariadne's own types read
 * from the row: times as ISO, authors as `user`, `ai` or `agent`.
 */
export function valueOf(
  row: DatabaseRow,
  field: Field,
): PropertyValue | undefined {
  if (field.id === TITLE_FIELD) return row.title.trim() || undefined;
  switch (field.type) {
    case 'createdTime':
      return row.createdAt;
    case 'editedTime':
      return row.updatedAt;
    case 'createdBy':
      return row.createdBy;
    case 'editedBy':
      return row.editedBy;
    default: {
      const value = row.values[field.id];
      return isEmptyValue(value) ? undefined : value;
    }
  }
}
