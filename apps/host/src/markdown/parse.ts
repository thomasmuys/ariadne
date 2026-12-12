import * as Y from 'yjs';
import { artifactFromLine } from '../artifacts/markdown.ts';
import { fileFromLine, type FileLookup } from '../files/markdown.ts';
import { readMathBlock } from './math.ts';
import { type LabelNames, tasksBlockFromLine } from './tasks-block.ts';
import { webEmbedFromLine } from './web-embed.ts';
import { databaseBlockFromLine } from './database-block.ts';
import { type Budget, count } from './parse/budget.ts';
import { paragraph, plainRun, text } from './parse/inline.ts';
import {
  CALLOUT,
  closesFence,
  DETAILS_OPEN,
  FENCE,
  HEADING,
  ITEM,
  LINE_BREAK,
  opensColumns,
  QUOTE,
  RULE,
  startsBlock,
  TODO,
} from './parse/syntax.ts';
import {
  continuesTable,
  splitRow,
  tableRow,
  tableStart,
} from './parse/tables.ts';
import { matchToggles, toggleParts } from './parse/toggles.ts';
import { columnWidths, readColumns } from './parse/columns.ts';

export { MarkdownError } from './parse/budget.ts';

/*
 * Reads the Markdown agents write into page blocks, as y-prosemirror stores
 * them for Tiptap (see write.ts for the other way). Markdown is untrusted:
 * blocks, nesting and formatted text are capped, and every reader takes at
 * least one line, so the parser always moves on.
 */

/** Deepest quote and toggle nesting kept; deeper levels become plain text. */
const MAX_DEPTH = 20;

/**
 * Turns Markdown into page blocks: headings, paragraphs, bullet and
 * numbered lists, quotes, code blocks and rules, with bold, italic, strike,
 * code, links and line breaks inside text. `[Title](ariadne:page/<id>)`
 * becomes a link to that page and `[T-12 Title](ariadne:task/<id>)` a task
 * chip; a link to `ariadne:artifact/<id>` alone in its paragraph embeds that
 * artifact, one to `ariadne:tasks?…` makes a tasks block, one to
 * `ariadne:web?…` a web embed and one to `ariadne:database?…` a database
 * block. Anything else stays as text. With `labels`,
 * a tasks block may name its label (`label=Bug`); with `files`, a link to
 * `ariadne-file://files/<id>` alone in its paragraph places that stored file.
 */
export function fromMarkdown(
  markdown: string,
  {
    labels,
    files,
  }: { labels?: LabelNames | undefined; files?: FileLookup | undefined } = {},
): Y.XmlElement[] {
  return parseBlocks(markdown.split(LINE_BREAK), 0, {
    budget: { blocks: 0 },
    labels,
    files,
  });
}

/** What every level of one parse shares. */
interface Shared {
  budget: Budget;
  /** Resolves a tasks block's label given by name (`label=Bug`). */
  labels: LabelNames | undefined;
  /** Finds stored files, for links that place one; none are placed without it. */
  files: FileLookup | undefined;
}

/** The lines being read, and how deep inside quotes and toggles they are. */
interface Source extends Shared {
  lines: string[];
  depth: number;
  /** Where each toggle in `lines` ends, found once when the first appears. */
  toggles?: Map<number, number>;
  /**
   * A line from which no `<!-- /columns -->` follows, once one search came
   * up empty: later openings need not search again.
   */
  columnsUnclosedFrom?: number;
}

/** A block (or blocks) read from line `i` on, and the line after it. */
interface Read {
  element: Y.XmlElement | Y.XmlElement[];
  next: number;
}

/** Reads one kind of block at line `i`, or undefined if it does not start there. */
type Reader = (source: Source, i: number) => Read | undefined;

/** In the order they are tried; a paragraph is the fallback. */
const READERS: Reader[] = [
  codeBlock,
  mathBlock,
  columns,
  heading,
  rule,
  table,
  toggle,
  quote,
  list,
];

function parseBlocks(
  lines: string[],
  depth: number,
  { budget, labels, files }: Shared,
): Y.XmlElement[] {
  const source: Source = { lines, depth, budget, labels, files };
  const out: Y.XmlElement[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i]!.trim()) {
      i++;
      continue;
    }
    const read = readBlock(source, i);
    if (Array.isArray(read.element)) out.push(...read.element);
    else out.push(read.element);
    i = read.next;
  }
  return out;
}

function readBlock(source: Source, i: number): Read {
  for (const reader of READERS) {
    const read = reader(source, i);
    if (read) return read;
  }
  return paragraphBlock(source, i);
}

/** Counts the block against the budget and hands it back. */
function counted(source: Source, element: Y.XmlElement, next: number): Read {
  count(source.budget);
  return { element, next };
}

function codeBlock(source: Source, i: number): Read | undefined {
  const { lines } = source;
  const fence = FENCE.exec(lines[i]!);
  if (!fence) return undefined;
  const marker = fence[1]!;
  let end = i + 1;
  while (end < lines.length && !closesFence(marker, lines[end]!)) end++;
  const code = lines.slice(i + 1, end);
  const element = new Y.XmlElement('codeBlock');
  const language = /^[\w+#.-]{1,40}/.exec(fence[2]!.trim())?.[0];
  if (language) element.setAttribute('language', language);
  if (code.length > 0) element.insert(0, [new Y.XmlText(code.join('\n'))]);
  return counted(source, element, end + 1);
}

/** A block equation between `$$` lines, or `$$…$$` on one line. */
function mathBlock(source: Source, i: number): Read | undefined {
  const read = readMathBlock(source.lines, i);
  return read && counted(source, read.element, read.next);
}

/**
 * A row of columns, only at the top of the page: inside a quote, toggle
 * or column the comments are just text. One column alone is read as its
 * blocks.
 */
function columns(source: Source, i: number): Read | undefined {
  const { lines, depth, budget } = source;
  if (depth > 0 || !opensColumns(lines[i]!)) return undefined;
  const unclosed = source.columnsUnclosedFrom;
  if (unclosed !== undefined && i >= unclosed) return undefined;
  const read = readColumns(lines, i);
  if (!read) {
    source.columnsUnclosedFrom = i;
    return undefined;
  }
  const parsed = read.columns.map((column) =>
    nestedBlocks(source, column.lines),
  );
  if (parsed.length < 2) {
    return { element: parsed[0] ?? [], next: read.next };
  }
  const widths = columnWidths(read.columns);
  const element = new Y.XmlElement('columnList');
  element.insert(
    0,
    parsed.map((blocks, index) => {
      count(budget);
      const column = new Y.XmlElement('column');
      const width = widths[index];
      if (width !== null && width !== undefined) {
        column.setAttribute('width', width as unknown as string);
      }
      column.insert(0, blocks);
      return column;
    }),
  );
  return counted(source, element, read.next);
}

function heading(source: Source, i: number): Read | undefined {
  const match = HEADING.exec(source.lines[i]!);
  if (!match) return undefined;
  const element = new Y.XmlElement('heading');
  element.setAttribute('level', match[1]!.length as unknown as string);
  const content = closingHashes(match[2]!);
  if (content) element.insert(0, text(content));
  return counted(source, element, i + 1);
}

/** Drops the optional closing #s of a heading, without a regex. */
function closingHashes(content: string): string {
  const trimmed = content.trimEnd();
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === '#') end--;
  if (end === trimmed.length) return trimmed;
  if (end === 0) return '';
  return /\s/.test(trimmed[end - 1]!)
    ? trimmed.slice(0, end).trimEnd()
    : trimmed;
}

function rule(source: Source, i: number): Read | undefined {
  if (!RULE.test(source.lines[i]!)) return undefined;
  return counted(source, new Y.XmlElement('horizontalRule'), i + 1);
}

function table(source: Source, i: number): Read | undefined {
  const { lines, budget } = source;
  const width = tableStart(lines, i);
  if (width === undefined) return undefined;
  const rows: Y.XmlElement[] = [];
  const head = splitRow(lines[i]!);
  // An empty header row stands for a table without one.
  if (head.some((cell) => cell))
    rows.push(tableRow({ cells: head, width, header: true }, budget));
  let next = i + 2;
  while (continuesTable(lines, next)) {
    const cells = splitRow(lines[next]!);
    rows.push(tableRow({ cells, width, header: false }, budget));
    next++;
  }
  if (rows.length === 0)
    rows.push(tableRow({ cells: [], width, header: false }, budget));
  const element = new Y.XmlElement('table');
  element.insert(0, rows);
  return counted(source, element, next);
}

function toggle(source: Source, i: number): Read | undefined {
  const { lines, depth } = source;
  if (depth >= MAX_DEPTH || !DETAILS_OPEN.test(lines[i]!)) return undefined;
  source.toggles ??= matchToggles(lines);
  const end = source.toggles.get(i);
  // Without its `</details>`, the line is just text.
  if (end === undefined) return undefined;
  const { summary, inner } = toggleParts(lines, i, end);
  const head = new Y.XmlElement('detailsSummary');
  if (summary) head.insert(0, [plainRun(summary)]);
  const content = new Y.XmlElement('detailsContent');
  content.insert(0, nestedBlocks(source, inner));
  const element = new Y.XmlElement('details');
  element.insert(0, [head, content]);
  return counted(source, element, end + 1);
}

/** Blocks one level deeper, with an empty paragraph standing in for none. */
function nestedBlocks(source: Source, lines: string[]): Y.XmlElement[] {
  const blocks = parseBlocks(lines, source.depth + 1, source);
  return blocks.length > 0 ? blocks : [paragraph([])];
}

/** A quote, or a callout when its first line is `[!NOTE]` or another kind. */
function quote(source: Source, i: number): Read | undefined {
  const { lines, depth } = source;
  if (depth >= MAX_DEPTH || !QUOTE.test(lines[i]!)) return undefined;
  let next = i;
  const quoted: string[] = [];
  while (next < lines.length && QUOTE.test(lines[next]!)) {
    quoted.push(lines[next]!.replace(/^\s*>[ \t]?/, ''));
    next++;
  }
  const kind = CALLOUT.exec(quoted[0]!.trim());
  if (kind) quoted.shift();
  const element = new Y.XmlElement(kind ? 'callout' : 'blockquote');
  if (kind) element.setAttribute('kind', kind[1]!.toLowerCase());
  element.insert(0, nestedBlocks(source, quoted));
  return counted(source, element, next);
}

/** A bullet, numbered or to-do list, as long as its items are of one kind. */
function list(source: Source, i: number): Read | undefined {
  const { lines, budget } = source;
  const first = ITEM.exec(lines[i]!);
  if (!first) return undefined;
  const ordered = /\d/.test(first[1]!);
  const todo = !ordered && TODO.test(first[2]!);
  const element = new Y.XmlElement(
    todo ? 'taskList' : ordered ? 'orderedList' : 'bulletList',
  );
  const start = parseInt(first[1]!, 10);
  if (ordered && start !== 1) {
    element.setAttribute('start', start as unknown as string);
  }
  const items: Y.XmlElement[] = [];
  let next = i;
  for (; next < lines.length; next++) {
    const item = listItem(lines[next]!, { ordered, todo });
    if (!item) break;
    count(budget);
    items.push(item);
  }
  element.insert(0, items);
  return counted(source, element, next);
}

/** The item `line` holds, if it is one of a list of this kind. */
function listItem(
  line: string,
  kind: { ordered: boolean; todo: boolean },
): Y.XmlElement | undefined {
  const match = ITEM.exec(line);
  if (!match || /\d/.test(match[1]!) !== kind.ordered) return undefined;
  const box = kind.ordered ? null : TODO.exec(match[2]!);
  if (!!box !== kind.todo) return undefined;
  const item = new Y.XmlElement(box ? 'taskItem' : 'listItem');
  if (box) item.setAttribute('checked', (box[1] !== ' ') as unknown as string);
  item.insert(0, [paragraph([box ? (box[2] ?? '') : match[2]!])]);
  return item;
}

/**
 * A paragraph runs until a blank line or another block starts. It always
 * takes at least this line, so the parser moves on whatever the line is.
 */
function paragraphBlock(source: Source, i: number): Read {
  const { lines } = source;
  let next = i + 1;
  while (
    next < lines.length &&
    lines[next]!.trim() &&
    !startsBlock(lines[next]!) &&
    tableStart(lines, next) === undefined
  ) {
    next++;
  }
  // A link to an artifact alone in its paragraph embeds the artifact, one
  // to `ariadne:tasks?…` makes a tasks block, one to `ariadne:web?…` a web
  // embed, one to `ariadne:database?…` a database block and one to a stored
  // file a file block.
  const line = lines[i]!;
  const { labels, files } = source;
  const embed =
    next === i + 1
      ? (artifactFromLine(line) ??
        tasksBlockFromLine(line, labels) ??
        webEmbedFromLine(line) ??
        databaseBlockFromLine(line) ??
        (files && fileFromLine(line, files)))
      : undefined;
  return counted(source, embed ?? paragraph(lines.slice(i, next)), next);
}
