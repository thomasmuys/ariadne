import {
  MAX_PROPERTY_CHOICES,
  type CsvColumn,
  type CsvImported,
  type CsvPreview,
  type CsvType,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../../db/index.ts';
import { PageError } from '../../page-rows.ts';
import type { PageStore } from '../../pages.ts';
import type { Databases, NewRow } from '../databases.ts';
import type { InputValue } from '../row-input.ts';
import { sameName } from '../row-input.ts';
import { cellInput, guessType } from './csv-guess.ts';
import { parseCsv, type CsvTable } from './csv-text.ts';

/*
 * A CSV file as a new database (#914): the first column the rows' titles,
 * every other column a property of the type guessed or chosen. A value
 * that doesn't fit its column's type is left empty and counted, so one
 * stray cell never stops an import.
 */

/** How many values a column shows beside its type. */
const SAMPLES = 3;
/** Longest property name kept. */
const MAX_NAME = 100;

/** The header's names, blanks and repeats numbered: no two the same. */
function columnNames(header: readonly string[], width: number): string[] {
  const names: string[] = [];
  for (let at = 0; at < width; at++) {
    const base =
      (header[at] ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) ||
      `Column ${at + 1}`;
    let name = base;
    for (let n = 2; names.some((taken) => sameName(taken, name)); n++) {
      const suffix = ` ${n}`;
      name = base.slice(0, MAX_NAME - suffix.length).trimEnd() + suffix;
    }
    names.push(name);
  }
  return names;
}

/** The table's columns, at least one, each named and its type guessed. */
function columnsOf(table: CsvTable): CsvColumn[] {
  const width = Math.max(
    1,
    table.header.length,
    ...table.rows.map((row) => row.length),
  );
  return columnNames(table.header, width).map((name, at) => {
    const cells = table.rows.map((row) => row[at] ?? '');
    return {
      name,
      type: at === 0 ? 'text' : guessType(cells),
      samples: cells
        .filter((cell) => cell.trim() !== '')
        .slice(0, SAMPLES)
        .map((cell) => cell.slice(0, 100)),
    };
  });
}

/** CSV `text` read; refused when it holds nothing. */
function tableOf(text: string): CsvTable {
  const table = parseCsv(text);
  if (table.header.length === 0) throw new PageError('This file is empty.');
  return table;
}

/** What CSV `text` holds, before the import. */
export function previewCsv(text: string): CsvPreview {
  const table = tableOf(text);
  return {
    columns: columnsOf(table),
    rows: table.rows.length,
    leftOut: table.leftOut,
  };
}

/** Each column after the title as it becomes a property, or null to skip. */
function propertyTypes(
  columns: readonly CsvColumn[],
  types: readonly (CsvType | null)[] | undefined,
): (CsvType | null)[] {
  if (types !== undefined && types.length !== columns.length - 1) {
    throw new PageError(
      `This file has ${columns.length - 1} columns after the title; give a type for each.`,
    );
  }
  return columns.slice(1).map((column, at) => {
    const type = types === undefined ? column.type : types[at];
    return type ?? null;
  });
}

/**
 * The rows as `addRows` takes them, by property name, and how many values
 * were left empty for not fitting.
 */
function rowsOf(
  table: CsvTable,
  columns: readonly CsvColumn[],
  types: readonly (CsvType | null)[],
): { rows: NewRow[]; emptied: number } {
  let emptied = 0;
  const rows = table.rows.map((cells) => {
    const values: Record<string, InputValue> = {};
    types.forEach((type, at) => {
      const cell = cells[at + 1] ?? '';
      if (type === null || cell.trim() === '') return;
      const input = cellInput(type, cell);
      if (input === undefined) emptied++;
      else if (input !== null) values[columns[at + 1]!.name] = input;
    });
    return { title: (cells[0] ?? '').trim().slice(0, 500), values, blocks: [] };
  });
  return { rows, emptied };
}

/**
 * The option names choice column `name` holds, first seen first, up to a
 * property's most; values naming others are left empty, and counted.
 */
function choicesIn(
  rows: readonly NewRow[],
  name: string,
): { choices: string[]; emptied: number } {
  const seen = new Map<string, string>();
  let emptied = 0;
  for (const { values } of rows) {
    const value = values[name];
    const names = Array.isArray(value) ? value : [value];
    const kept = names.filter((choice): choice is string => {
      if (typeof choice !== 'string') return false;
      const key = choice.toLocaleLowerCase();
      if (!seen.has(key) && seen.size < MAX_PROPERTY_CHOICES) {
        seen.set(key, choice);
      }
      if (seen.has(key)) return true;
      emptied++;
      return false;
    });
    if (kept.length === names.length) continue;
    (values as Record<string, InputValue>)[name] = Array.isArray(value)
      ? kept
      : null;
  }
  return { choices: [...seen.values()], emptied };
}

/**
 * Makes a new database from CSV `text`, titled `title`, at the end of the
 * pages under `parentId` (or the top level, in `projectId`). All or none.
 */
export function importCsv(
  {
    db,
    pages,
    databases,
  }: { db: WorkspaceDb; pages: PageStore; databases: Databases },
  input: {
    text: string;
    title: string;
    parentId: string | null;
    projectId: string | null;
    types?: readonly (CsvType | null)[] | undefined;
  },
  origin: unknown,
): CsvImported {
  if (input.parentId !== null && pages.databases.is(input.parentId)) {
    throw new PageError(
      'A CSV file becomes a database of its own: put it in a page that is not a database.',
    );
  }
  const table = tableOf(input.text);
  const columns = columnsOf(table);
  const types = propertyTypes(columns, input.types);
  const { rows, emptied: unfit } = rowsOf(table, columns, types);
  let emptied = unfit;
  const choices = types.map((type, at) => {
    if (type !== 'select' && type !== 'multiSelect') return [];
    const found = choicesIn(rows, columns[at + 1]!.name);
    emptied += found.emptied;
    return found.choices;
  });
  const database = pages.hold(() =>
    db.transaction(() => {
      const { id } = pages.create(
        input.parentId,
        input.title.trim() || 'Untitled',
        origin,
        input.projectId,
      );
      const made = pages.setDatabase(id, true, origin);
      types.forEach((type, at) => {
        if (type === null) return;
        const { name } = columns[at + 1]!;
        databases.rows.addProperty(
          id,
          { name, type, choices: choices[at] },
          origin,
        );
      });
      if (rows.length > 0) databases.addRows(id, rows, origin);
      return made;
    }),
  );
  return { database, rows: rows.length, emptied };
}
