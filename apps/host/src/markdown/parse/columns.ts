import { closesColumns, closesFence, columnMark, FENCE } from './syntax.ts';

/*
 * Columns, written between HTML comments so any Markdown reader shows the
 * blocks one after another, in order:
 *
 *   <!-- columns -->
 *   <!-- column 40% -->
 *   blocks of the first column
 *   <!-- column 60% -->
 *   blocks of the second column
 *   <!-- /columns -->
 *
 * The widths are optional; without them the columns share the row evenly.
 */

/** The most columns side by side, as in the editor. */
const MAX_COLUMNS = 5;

/** One column as read: its lines, and its width if it gave one. */
export interface ColumnLines {
  lines: string[];
  width: number | null;
}

/**
 * The columns that open at line `i`, and the line after `<!-- /columns -->`.
 * Undefined when they are never closed. Lines inside code blocks are not
 * read as markers. Columns past the fifth go into the fifth.
 */
export function readColumns(
  lines: string[],
  i: number,
): { columns: ColumnLines[]; next: number } | undefined {
  const columns: ColumnLines[] = [];
  let current: ColumnLines = { lines: [], width: null };
  let fence: string | undefined;
  for (let at = i + 1; at < lines.length; at++) {
    const line = lines[at]!;
    if (fence) {
      if (closesFence(fence, line)) fence = undefined;
      current.lines.push(line);
      continue;
    }
    const opened = FENCE.exec(line);
    if (opened) {
      fence = opened[1];
      current.lines.push(line);
      continue;
    }
    if (closesColumns(line)) {
      columns.push(current);
      return { columns, next: at + 1 };
    }
    const width = columnMark(line);
    if (width === undefined) {
      current.lines.push(line);
    } else if (columns.length === 0 && !current.lines.some((l) => l.trim())) {
      // Nothing before the first `<!-- column -->`: that is the first.
      current = { lines: [], width };
    } else if (columns.length + 1 < MAX_COLUMNS) {
      columns.push(current);
      current = { lines: [], width };
    } else {
      // Too many: the rest joins the last column.
      current.lines.push('');
    }
  }
  return undefined;
}

/** The narrowest share a column may have, as in the editor. */
const MIN_SHARE = 0.1;

/**
 * The widths to store: each column's share, scaled so they fill the row,
 * when every column gave one and none is narrower than a column may be;
 * otherwise none, so the row splits evenly.
 */
export function columnWidths(columns: ColumnLines[]): (number | null)[] {
  const widths = columns.map((column) => column.width);
  const none = widths.map(() => null);
  if (widths.some((width) => width === null)) return none;
  const total = widths.reduce<number>((sum, width) => sum + width!, 0);
  const shares = widths.map((width) => width! / total);
  if (shares.some((share) => share < MIN_SHARE)) return none;
  return shares.map((share) => Math.round(share * 1000) / 1000);
}
