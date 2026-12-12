import {
  isEmptyValue,
  propertyValueText,
  type LinkWords,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { queryRows, shownProperties, today } from '@ariadne/database';
import { PageError } from '../../page-rows.ts';
import type { Databases } from '../databases.ts';
import { toCsv } from './csv-text.ts';

/*
 * A view's rows as CSV (#914): the rows it shows, in its order, with the
 * title and its shown columns. Values are written as an import reads them
 * back: numbers plain, options by name, dates as 2026-12-31, ticks as Yes
 * or No, links by their titles.
 */

/** One value as CSV words. */
function cellText(
  property: Property,
  value: PropertyValue | undefined,
  words: LinkWords,
): string {
  if (property.type === 'checkbox') return value === true ? 'Yes' : 'No';
  if (value === undefined || isEmptyValue(value)) return '';
  // A number as stored, not as formatted, so it reads back the same.
  if (property.type === 'number' && typeof value === 'number') {
    return String(value);
  }
  return propertyValueText(property, value, words);
}

/** Characters a file name can't hold on Windows, macOS or Linux. */
const UNSAFE = new Set('\\/:*?"<>|');

/** A file name from a title: what a file system refuses made a space. */
function fileNameOf(title: string): string {
  const safe = [...title]
    .map((char) => (UNSAFE.has(char) || char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${safe || 'Untitled'}.csv`;
}

/**
 * Database `databaseId`'s rows as CSV text, as view `viewId` shows them;
 * every row and column in the database's order when left out.
 */
export function exportCsv(
  databases: Databases,
  { databaseId, viewId }: { databaseId: string; viewId?: string | undefined },
  title: string,
): { fileName: string; text: string } {
  const table = databases.table(databaseId);
  let { properties, rows } = table;
  let name = title || 'Untitled';
  if (viewId !== undefined) {
    const view = databases.views
      .list(databaseId)
      .find((found) => found.id === viewId);
    if (!view) throw new PageError('That view is gone.');
    name = `${name} - ${view.name}`;
    const { filter, sorts } = view.settings;
    properties = shownProperties(table.properties, view.settings);
    rows = queryRows(
      table,
      { filter, sorts },
      { now: today(), words: databases.linkWords(table.rows) },
    );
  }
  const words = databases.linkWords(rows);
  const lines = [
    ['Title', ...properties.map((p) => p.name)],
    ...rows.map((row) => [
      row.title,
      ...properties.map((p) => cellText(p, row.values[p.id], words)),
    ]),
  ];
  return {
    fileName: fileNameOf(name),
    text: toCsv(lines),
  };
}
