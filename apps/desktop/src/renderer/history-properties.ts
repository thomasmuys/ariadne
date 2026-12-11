import type { Property, RowValues } from '@ariadne/contracts';
import { cellOf } from './databases/property-display.ts';
import { el } from './dom.ts';

/** A row's values as a version kept them, beside its values now (#935). */
export interface RowVersion {
  properties: Property[];
  values: RowValues;
  now: RowValues;
}

/** The properties that have a value in `values`, in their order. */
const filled = (row: RowVersion, values: RowValues) =>
  row.properties
    .map((property) => ({
      property,
      cell: cellOf(property, values[property.id]),
    }))
    .filter(
      ({ property, cell }) =>
        cell.words !== 'Empty' &&
        !(property.type === 'checkbox' && values[property.id] !== true),
    );

/**
 * The version's values (or the row's now) as lines `Name: value`, to
 * compare like the page's text. None for a page that is no row.
 */
export function propertyLines(
  row: RowVersion | null,
  which: 'values' | 'now',
): string[] {
  if (!row) return [];
  return filled(row, row[which]).map(
    ({ property, cell }) => `${property.name}: ${cell.words}`,
  );
}

/** Whether a restore of this version changes the row's values. */
export const changesValues = (row: RowVersion | null): boolean =>
  !!row &&
  propertyLines(row, 'values').join('\n') !==
    propertyLines(row, 'now').join('\n');

/**
 * The version's values as the row page shows them, above its text; none
 * when it kept no values.
 */
export function propertyList(row: RowVersion | null): HTMLElement | undefined {
  if (!row) return undefined;
  const lines = filled(row, row.values);
  if (lines.length === 0) return undefined;
  const list = el(
    'ul',
    { className: 'property-list history-properties' },
    ...lines.map(({ property, cell }) =>
      el(
        'li',
        { className: 'property' },
        el('span', { className: 'property-name', textContent: property.name }),
        el('span', { className: 'property-value' }, ...cell.nodes),
      ),
    ),
  );
  list.setAttribute('aria-label', 'Properties');
  return list;
}
