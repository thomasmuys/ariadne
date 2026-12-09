import {
  COMMENT_MARK,
  PAGE_CONTENT_FIELD,
  PAGE_LINK_PREFIX,
  PageId,
  TASK_LINK_PREFIX,
  TaskId,
} from '@ariadne/contracts';
import * as Y from 'yjs';

/*
 * Pages are Tiptap documents stored by y-prosemirror: each block is an
 * XmlElement named after its node type, text is XmlText with marks as
 * attributes ({ bold: {} }, { link: { href } }). Agents read and write
 * Markdown, so these convert between the two for the common blocks.
 */

type Marks = Record<string, unknown>;

interface Op {
  insert?: unknown;
  attributes?: Marks;
}

// ── Yjs → Markdown ─────────────────────────────────────────────────────────

/** A page's current title, or undefined once it is deleted. */
export type TitleOf = (id: string) => string | undefined;
/** A task's current key and title, or undefined once it is deleted. */
export type TaskOf = (id: string) => { key: string; title: string } | undefined;

/** Where chips get the titles they show. */
interface Chips {
  titleOf: TitleOf;
  taskOf: TaskOf;
}

/**
 * The page as Markdown. Blocks it cannot express become plain text. Links to
 * other pages become `[Title](ariadne:page/<id>)`, with the title from
 * `titleOf` when given, since chips show a page's current title. Task
 * chips become `[T-12 Title](ariadne:task/<id>)`, from `taskOf` likewise.
 */
export function toMarkdown(
  doc: Y.Doc,
  titleOf: TitleOf = () => undefined,
  taskOf: TaskOf = () => undefined,
): string {
  return blocks(doc.getXmlFragment(PAGE_CONTENT_FIELD).toArray(), {
    titleOf,
    taskOf,
  })
    .join('\n\n')
    .trim();
}

function blocks(
  nodes: (Y.XmlElement | Y.XmlText | Y.XmlHook)[],
  chips: Chips,
): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (node instanceof Y.XmlElement) {
      const text = block(node, chips);
      if (text !== undefined) out.push(text);
    }
  }
  return out;
}

function block(node: Y.XmlElement, chips: Chips): string | undefined {
  const attr = (name: string) => node.getAttribute(name) as unknown;
  switch (node.nodeName) {
    case 'paragraph':
      return escapeStart(inline(node, chips));
    case 'heading': {
      const level = Math.min(Math.max(Number(attr('level')) || 1, 1), 6);
      return `${'#'.repeat(level)} ${inline(node, chips)}`;
    }
    case 'bulletList':
    case 'orderedList': {
      const start = Number(attr('start')) || 1;
      return node
        .toArray()
        .filter((item): item is Y.XmlElement => item instanceof Y.XmlElement)
        .map((item, i) => {
          const marker =
            node.nodeName === 'orderedList' ? `${start + i}.` : '-';
          const body = blocks(item.toArray(), chips).join('\n\n');
          return `${marker} ${indent(body, ' '.repeat(marker.length + 1))}`;
        })
        .join('\n');
    }
    case 'taskList':
      return node
        .toArray()
        .filter((item): item is Y.XmlElement => item instanceof Y.XmlElement)
        .map((item) => {
          const checked = item.getAttribute('checked') as unknown;
          const box = checked === true || checked === 'true' ? '[x]' : '[ ]';
          const body = blocks(item.toArray(), chips).join('\n\n');
          return `- ${box} ${indent(body, '  ')}`;
        })
        .join('\n');
    case 'blockquote':
      return blocks(node.toArray(), chips)
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'codeBlock': {
      const language =
        typeof attr('language') === 'string' ? attr('language') : '';
      const code = node
        .toArray()
        .map((child) => (child instanceof Y.XmlText ? child.toString() : ''))
        .join('');
      const fence = code.includes('```') ? '~~~' : '```';
      return `${fence}${String(language)}\n${code}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    case 'callout': {
      // GitHub's alert syntax, which agents and GitHub both read.
      const kind = String(attr('kind') ?? '').toUpperCase();
      const tag = CALLOUT_KINDS.has(kind) ? kind : 'NOTE';
      const body = blocks(node.toArray(), chips).join('\n\n');
      return [`[!${tag}]`, ...(body ? body.split('\n') : [])]
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    }
    case 'details':
      return toggle(node, chips);
    case 'table':
      return table(node, chips);
    case 'image':
      return `![${escape(String(attr('alt') ?? ''))}](${String(attr('src') ?? '')})`;
    case 'videoEmbed':
      return `[Video: ${String(attr('provider') ?? '')} ${String(attr('videoId') ?? '')}]`;
    case 'linkCard': {
      const url = String(attr('url') ?? '');
      const title = String(attr('title') ?? '') || url;
      return `[${escape(title)}](${url})`;
    }
    default: {
      // Unknown containers: keep their text.
      const inner = blocks(node.toArray(), chips);
      return inner.length > 0
        ? inner.join('\n\n')
        : inline(node, chips) || undefined;
    }
  }
}

/** The kinds of callout, as GitHub writes them: `> [!WARNING]`. */
const CALLOUT_KINDS = new Set([
  'NOTE',
  'TIP',
  'IMPORTANT',
  'WARNING',
  'CAUTION',
]);

function childElements(node: Y.XmlElement): Y.XmlElement[] {
  return node
    .toArray()
    .filter((child): child is Y.XmlElement => child instanceof Y.XmlElement);
}

/** A toggle as HTML `<details>`, which GitHub folds too. */
function toggle(node: Y.XmlElement, chips: Chips): string {
  const parts = childElements(node);
  const summary = parts.find((part) => part.nodeName === 'detailsSummary');
  const content = parts.find((part) => part.nodeName === 'detailsContent');
  // `<` would end the summary early or start a tag.
  // Only `</summary>` could end the summary early.
  const title = summary
    ? inline(summary, chips).replace(/<\/summary/gi, '\\</summary')
    : '';
  const body = content ? blocks(content.toArray(), chips).join('\n\n') : '';
  return [
    '<details>',
    `<summary>${title}</summary>`,
    ...(body ? ['', body] : []),
    '',
    '</details>',
  ].join('\n');
}

/**
 * A table as a GitHub table. A table without a header row gets an empty one,
 * since Markdown tables always have one. Line breaks and further paragraphs
 * in a cell become `<br>`.
 */
function table(node: Y.XmlElement, chips: Chips): string {
  const rows = childElements(node).map((row) =>
    childElements(row).map((cell) => ({
      header: cell.nodeName === 'tableHeader',
      text: cellText(cell, chips),
    })),
  );
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const hasHeader = rows[0]?.every((cell) => cell.header) ?? false;
  const header = hasHeader ? rows.shift()!.map((cell) => cell.text) : [];
  return [
    line(header),
    line(Array.from({ length: width }, () => '---')),
    ...rows.map((row) => line(row.map((cell) => cell.text))),
  ].join('\n');
}

/**
 * A cell on one line: its paragraphs' text, with `<br>` for line breaks and
 * between paragraphs. Built from the nodes, so no escape in the text can be
 * mistaken for a break.
 */
function cellText(cell: Y.XmlElement, chips: Chips): string {
  return childElements(cell)
    .map((block) =>
      block.nodeName === 'paragraph' || block.nodeName === 'heading'
        ? escapeStart(inline(block, chips, '<br>'))
        : (blocks([block], chips)[0] ?? '').replace(/\n+/g, ' '),
    )
    .join('<br>')
    .replaceAll('|', '\\|');
}

function indent(text: string, pad: string): string {
  return text.replace(/\n/g, `\n${pad}`);
}

/** Characters that would start Markdown formatting in plain text. */
function escape(text: string): string {
  return (
    text
      .replace(/([\\`*_~[\]])/g, '\\$1')
      // Tags Ariadne reads (toggles, breaks in table cells) stay text.
      .replace(/<(\/?details|br)\b/gi, '\\<$1')
  );
}

/** A paragraph that starts like a heading, list or quote must not read as one. */
function escapeStart(text: string): string {
  // Each line counts: the one after a line break is read as a new line too.
  return text.split('\n').map(escapeLine).join('\n');
}

function escapeLine(line: string): string {
  const lead = line.length - line.trimStart().length;
  const text = line.slice(lead);
  const marker = /^(#{1,6}\s|[-+>]|\d{1,9}[.)](?=\s|$))/.exec(text);
  if (!marker) return line;
  const at = lead + marker[0].search(/[#+>.)-]/);
  return `${line.slice(0, at)}\\${line.slice(at)}`;
}

/**
 * A block's text runs without comment marks, which Markdown has no form
 * for. Runs a comment split are joined again, or `**ab**` with a comment on
 * `b` would read `**a****b**`.
 */
function textRuns(ops: Op[]): { insert: string; attributes: Marks }[] {
  const runs: { insert: string; attributes: Marks; key: string }[] = [];
  for (const op of ops) {
    if (typeof op.insert !== 'string') continue;
    const attributes: Marks = {};
    for (const [name, value] of Object.entries(op.attributes ?? {})) {
      if (name !== COMMENT_MARK && !name.startsWith(`${COMMENT_MARK}--`))
        attributes[name] = value;
    }
    const key = JSON.stringify(attributes);
    const last = runs.at(-1);
    if (last && last.key === key) last.insert += op.insert;
    else runs.push({ insert: op.insert, attributes, key });
  }
  return runs;
}

function inline(node: Y.XmlElement, chips: Chips, lineBreak = '\\\n'): string {
  let out = '';
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) {
      for (const op of textRuns(child.toDelta() as Op[])) {
        out += marked(op.insert, op.attributes);
      }
    } else if (
      child instanceof Y.XmlElement &&
      child.nodeName === 'hardBreak'
    ) {
      out += lineBreak;
    } else if (child instanceof Y.XmlElement && child.nodeName === 'pageLink') {
      out += pageLink(child, chips.titleOf);
    } else if (
      child instanceof Y.XmlElement &&
      child.nodeName === 'taskMention'
    ) {
      out += taskMention(child, chips.taskOf);
    }
  }
  return out;
}

function pageLink(node: Y.XmlElement, titleOf: TitleOf): string {
  const id = node.getAttribute('pageId') as unknown;
  if (typeof id !== 'string' || !PageId.safeParse(id).success) return '';
  const stored = node.getAttribute('title') as unknown;
  const title = titleOf(id) ?? (typeof stored === 'string' ? stored : '');
  return pageLinkMarkdown(id, title);
}

/** `[Title](ariadne:page/<id>)`, on one line: a line break would end it. */
export function pageLinkMarkdown(id: string, title: string): string {
  const label = escape(title.replace(/\s+/g, ' ').trim() || 'Untitled');
  return `[${label}](${PAGE_LINK_PREFIX}${id})`;
}

function taskMention(node: Y.XmlElement, taskOf: TaskOf): string {
  const id = node.getAttribute('taskId') as unknown;
  if (typeof id !== 'string' || !TaskId.safeParse(id).success) return '';
  const stored = (name: string) => {
    const value = node.getAttribute(name) as unknown;
    return typeof value === 'string' ? value : '';
  };
  const task = taskOf(id) ?? { key: stored('key'), title: stored('title') };
  const title = task.title.replace(/\s+/g, ' ').trim() || 'Untitled';
  const label = escape(task.key ? `${task.key} ${title}` : title);
  return `[${label}](${TASK_LINK_PREFIX}${id})`;
}

function marked(text: string, marks: Marks): string {
  if ('code' in marks) {
    const fence = text.includes('`') ? '``' : '`';
    return `${fence}${text}${fence}`;
  }
  // Keep spaces outside the markers, or Markdown ignores them. No regex:
  // a long run of spaces would make one backtrack for seconds.
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  if (end <= start) return text;
  const lead = text.slice(0, start);
  const core = text.slice(start, end);
  const trail = text.slice(end);
  let out = escape(core);
  if ('bold' in marks) out = `**${out}**`;
  if ('italic' in marks) out = `*${out}*`;
  if ('strike' in marks) out = `~~${out}~~`;
  const link = marks.link as { href?: unknown } | undefined;
  if (link && typeof link.href === 'string') out = `[${out}](${link.href})`;
  return `${lead}${out}${trail}`;
}

// ── Markdown → Yjs ─────────────────────────────────────────────────────────

/** Most blocks one piece of Markdown may turn into. */
const MAX_BLOCKS = 2000;
/** Deepest quote nesting kept; deeper levels become plain text. */
const MAX_DEPTH = 20;
/** Longest paragraph that gets inline formatting; longer ones stay plain. */
const MAX_FORMATTED = 5000;

/** Markdown an agent sent that cannot be stored, in words for the agent. */
export class MarkdownError extends Error {}

const LINE_BREAK = /\r\n?|\n|\u2028|\u2029/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^(#{1,6})[ \t]+(.*)$/;
const ITEM = /^\s*([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>/;
/** A to-do item's box, after its `- `: `[ ]` or `[x]`. */
const TODO = /^\[([ xX])\](?:[ \t]+(.*))?$/;

/** `<details>` or `<details open>`, alone or before its `<summary>`. */
const DETAILS_OPEN = /^\s*<details(?:\s+open(?:="[^"]{0,20}")?)?\s*>/i;
const CALLOUT = /^\[!(note|tip|important|warning|caution)\]\s*$/i;

/** Whether `line` ends a code block opened with `marker`. */
function closesFence(marker: string, line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= marker.length &&
    [...trimmed].every((char) => char === marker[0])
  );
}

/** Whether a line starts a block other than a paragraph. */
function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    ITEM.test(line) ||
    QUOTE.test(line) ||
    DETAILS_OPEN.test(line)
  );
}

/**
 * A table row's cells, split on `|` that is not escaped. Leading and trailing
 * pipes are optional; `\|` is a pipe inside a cell.
 */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  const trimmed = line.trim();
  for (let i = 0; i < trimmed.length; i++) {
    const char = trimmed[i]!;
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (char === '|') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  if (trimmed.startsWith('|')) cells.shift();
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop();
  return cells.map((cell) => cell.trim());
}

/** Whether a table starts at line `i`: a header row, then `| --- | :-: |`. */
function tableStart(lines: string[], i: number): number | undefined {
  const head = lines[i];
  const rule = lines[i + 1];
  if (!head?.includes('|') || !rule?.includes('|')) return undefined;
  if (startsBlock(head) || !/^[\s|:-]+$/.test(rule)) return undefined;
  // A paragraph line ending in a break, not a row.
  if (head.trimEnd().endsWith('\\')) return undefined;
  const marks = splitRow(rule);
  if (marks.length === 0) return undefined;
  if (!marks.every((cell) => /^:?-+:?$/.test(cell))) return undefined;
  return splitRow(head).length === marks.length ? marks.length : undefined;
}

/**
 * Turns Markdown into page blocks: headings, paragraphs, bullet and
 * numbered lists, quotes, code blocks and rules, with bold, italic, strike,
 * code, links and line breaks inside text. `[Title](ariadne:page/<id>)`
 * becomes a link to that page and `[T-12 Title](ariadne:task/<id>)` a task
 * chip. Anything else stays as text.
 */
export function fromMarkdown(markdown: string): Y.XmlElement[] {
  return parseBlocks(markdown.split(LINE_BREAK), 0, { blocks: 0 });
}

/** Counts blocks at every level, list items included, against the limit. */
function count(budget: { blocks: number }): void {
  budget.blocks++;
  if (budget.blocks > MAX_BLOCKS) {
    throw new MarkdownError(
      `That is more than ${MAX_BLOCKS} blocks, counting list items and quoted lines; send less at a time.`,
    );
  }
}

function parseBlocks(
  lines: string[],
  depth: number,
  budget: { blocks: number },
): Y.XmlElement[] {
  const out: Y.XmlElement[] = [];
  /** Where each toggle in `lines` ends, found once when the first appears. */
  let toggles: Map<number, number> | undefined;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const closing = (candidate: string) => closesFence(marker, candidate);
      const code: string[] = [];
      i++;
      while (i < lines.length && !closing(lines[i]!)) {
        code.push(lines[i]!);
        i++;
      }
      i++;
      const element = new Y.XmlElement('codeBlock');
      const language = /^[\w+#.-]{1,40}/.exec(fence[2]!.trim())?.[0];
      if (language) element.setAttribute('language', language);
      if (code.length > 0) element.insert(0, [new Y.XmlText(code.join('\n'))]);
      count(budget);
      out.push(element);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const element = new Y.XmlElement('heading');
      element.setAttribute('level', heading[1]!.length as unknown as string);
      const content = closingHashes(heading[2]!);
      if (content) element.insert(0, text(content));
      count(budget);
      out.push(element);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      count(budget);
      out.push(new Y.XmlElement('horizontalRule'));
      i++;
      continue;
    }
    const width = tableStart(lines, i);
    if (width !== undefined) {
      const element = new Y.XmlElement('table');
      const rows: Y.XmlElement[] = [];
      const head = splitRow(line);
      // An empty header row stands for a table without one.
      if (head.some((cell) => cell))
        rows.push(tableRow(head, width, true, budget));
      i += 2;
      while (
        i < lines.length &&
        lines[i]!.includes('|') &&
        lines[i]!.trim() &&
        !startsBlock(lines[i]!)
      ) {
        rows.push(tableRow(splitRow(lines[i]!), width, false, budget));
        i++;
      }
      if (rows.length === 0) rows.push(tableRow([], width, false, budget));
      element.insert(0, rows);
      count(budget);
      out.push(element);
      continue;
    }
    if (DETAILS_OPEN.test(line) && depth < MAX_DEPTH) {
      toggles ??= matchToggles(lines);
      const close = toggles.get(i);
      // Without its `</details>`, the line is just text.
      if (close !== undefined) {
        out.push(toggleElement(lines, i, close, depth, budget));
        i = close + 1;
        continue;
      }
    }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) {
        quoted.push(lines[i]!.replace(/^\s*>[ \t]?/, ''));
        i++;
      }
      const kind = CALLOUT.exec(quoted[0]!.trim());
      if (kind) quoted.shift();
      const element = new Y.XmlElement(kind ? 'callout' : 'blockquote');
      if (kind) element.setAttribute('kind', kind[1]!.toLowerCase());
      const inner = parseBlocks(quoted, depth + 1, budget);
      element.insert(0, inner.length > 0 ? inner : [paragraph([])]);
      count(budget);
      out.push(element);
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const ordered = /\d/.test(first[1]!);
      const todo = !ordered && TODO.test(first[2]!);
      const list = new Y.XmlElement(
        todo ? 'taskList' : ordered ? 'orderedList' : 'bulletList',
      );
      const start = parseInt(first[1]!, 10);
      if (ordered && start !== 1) {
        list.setAttribute('start', start as unknown as string);
      }
      const items: Y.XmlElement[] = [];
      while (i < lines.length) {
        const match = ITEM.exec(lines[i]!);
        if (!match || /\d/.test(match[1]!) !== ordered) break;
        const box = ordered ? null : TODO.exec(match[2]!);
        if (!!box !== todo) break;
        count(budget);
        const listItem = new Y.XmlElement(todo ? 'taskItem' : 'listItem');
        if (box) {
          listItem.setAttribute(
            'checked',
            (box[1] !== ' ') as unknown as string,
          );
        }
        listItem.insert(0, [paragraph([box ? (box[2] ?? '') : match[2]!])]);
        items.push(listItem);
        i++;
      }
      list.insert(0, items);
      count(budget);
      out.push(list);
      continue;
    }
    // A paragraph runs until a blank line or another block starts. It always
    // takes at least this line, so the loop moves on whatever the line is.
    const parts = [line];
    i++;
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !startsBlock(lines[i]!) &&
      tableStart(lines, i) === undefined
    ) {
      parts.push(lines[i]!);
      i++;
    }
    count(budget);
    out.push(paragraph(parts));
  }
  return out;
}

/** A table row of `width` cells; missing cells are empty, extra ones dropped. */
function tableRow(
  cells: string[],
  width: number,
  header: boolean,
  budget: { blocks: number },
): Y.XmlElement {
  const row = new Y.XmlElement('tableRow');
  const out: Y.XmlElement[] = [];
  for (let i = 0; i < width; i++) {
    count(budget);
    const cell = new Y.XmlElement(header ? 'tableHeader' : 'tableCell');
    cell.insert(0, [cellParagraph(cells[i] ?? '')]);
    out.push(cell);
  }
  row.insert(0, out);
  return row;
}

/** A cell's text as a paragraph, with `<br>` as line breaks. */
function cellParagraph(source: string): Y.XmlElement {
  const element = new Y.XmlElement('paragraph');
  const children: (Y.XmlText | Y.XmlElement)[] = [];
  splitBreaks(source).forEach((part, index) => {
    if (index > 0) children.push(new Y.XmlElement('hardBreak'));
    if (part.trim()) children.push(...text(part.trim()));
  });
  if (children.length > 0) element.insert(0, children);
  return element;
}

/**
 * Splits a cell on `<br>`, except an escaped one (`\<br>`) or one inside a
 * code span. One pass: a backtick run closes only the code it opened.
 */
function splitBreaks(source: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let code = 0;
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (char === '\\' && !code) {
      i += 2;
    } else if (char === '`') {
      let run = 0;
      while (source[i + run] === '`') run++;
      if (!code) code = run;
      else if (run === code) code = 0;
      i += run;
    } else if (!code && char === '<') {
      const tag = /^<br\s{0,5}\/?>/i.exec(source.slice(i, i + 12));
      if (tag) {
        parts.push(source.slice(start, i));
        i += tag[0].length;
        start = i;
      } else {
        i++;
      }
    } else {
      i++;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

/**
 * The start of a toggle: `<details>` alone, or followed by
 * `<summary>…</summary>` and maybe the content. Anything else after the tag
 * means it is text that mentions one.
 */
function toggleOpening(
  line: string,
): { summary: string; after: string } | undefined {
  const open = DETAILS_OPEN.exec(line);
  if (!open) return undefined;
  let after = line.slice(open[0].length).trim();
  let summary = '';
  if (after.toLowerCase().startsWith('<summary>')) {
    const end = summaryEnd(after);
    if (end === -1) return undefined;
    summary = after.slice('<summary>'.length, end).trim();
    after = after.slice(end + '</summary>'.length).trim();
  } else if (after) {
    return undefined;
  }
  return { summary, after };
}

/** Where the first `</summary>` that is not escaped starts, or -1. */
function summaryEnd(text: string): number {
  const lower = text.toLowerCase();
  let at = lower.indexOf('</summary>');
  while (at > 0 && lower[at - 1] === '\\') {
    at = lower.indexOf('</summary>', at + 1);
  }
  return at;
}

/** The text before a `</details>` that ends `line`, if it ends with one. */
function toggleClosing(line: string): string | undefined {
  const trimmed = line.trimEnd();
  if (!trimmed.toLowerCase().endsWith('</details>')) return undefined;
  const before = trimmed.slice(0, -'</details>'.length);
  // An escaped tag is text.
  return before.endsWith('\\') ? undefined : before.trim();
}

/**
 * Pairs each toggle's opening line with its closing line, in one pass, so
 * many unclosed toggles cost no more than closed ones. Code blocks are
 * skipped, as the parser skips them.
 */
function matchToggles(lines: string[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const open: number[] = [];
  let fence: string | undefined;
  lines.forEach((line, index) => {
    if (fence) {
      if (closesFence(fence, line)) fence = undefined;
      return;
    }
    const marker = FENCE.exec(line)?.[1];
    if (marker) {
      fence = marker;
      return;
    }
    const opening = toggleOpening(line);
    if (opening) {
      if (toggleClosing(opening.after) !== undefined) pairs.set(index, index);
      else open.push(index);
      return;
    }
    if (open.length > 0 && toggleClosing(line) !== undefined) {
      pairs.set(open.pop()!, index);
    }
  });
  return pairs;
}

/** The toggle from line `start` to its closing line `end`. */
function toggleElement(
  lines: string[],
  start: number,
  end: number,
  depth: number,
  budget: { blocks: number },
): Y.XmlElement {
  let { summary, after } = toggleOpening(lines[start]!)!;
  // The summary may follow on the next line, as GitHub writes it.
  let from = start + 1;
  const next = lines[from]?.trim() ?? '';
  if (
    !summary &&
    !after &&
    from < end &&
    next.toLowerCase().startsWith('<summary>')
  ) {
    const close = summaryEnd(next);
    if (close !== -1) {
      summary = next.slice('<summary>'.length, close).trim();
      after = next.slice(close + '</summary>'.length).trim();
      from++;
    }
  }
  const inner: string[] = [];
  if (start === end) {
    inner.push(toggleClosing(after) ?? '');
  } else {
    if (after) inner.push(after);
    inner.push(...lines.slice(from, end));
    const before = toggleClosing(lines[end]!);
    if (before) inner.push(before);
  }
  const element = new Y.XmlElement('details');
  const head = new Y.XmlElement('detailsSummary');
  if (summary) head.insert(0, [plainRun(summary)]);
  const content = new Y.XmlElement('detailsContent');
  const blocks = parseBlocks(inner, depth + 1, budget);
  content.insert(0, blocks.length > 0 ? blocks : [paragraph([])]);
  element.insert(0, [head, content]);
  count(budget);
  return element;
}

/**
 * Inline Markdown as one text run, for places that take text only (a
 * toggle's summary): links to pages and tasks keep just their label.
 */
function plainRun(markdown: string): Y.XmlText {
  const pieces: Piece[] = [];
  if (markdown.length > MAX_FORMATTED) pieces.push([markdown, {}]);
  else parseInline(markdown, {}, pieces, 0);
  const run = new Y.XmlText();
  let at = 0;
  for (const piece of pieces) {
    const [value, marks] =
      piece instanceof Y.XmlElement
        ? [String(piece.getAttribute('title') ?? ''), {}]
        : piece;
    if (!value) continue;
    run.insert(at, value, marks);
    at += value.length;
  }
  return run;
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

/** A paragraph from its source lines. A line ending in \ or two spaces breaks. */
function paragraph(lines: string[]): Y.XmlElement {
  const element = new Y.XmlElement('paragraph');
  const children: (Y.XmlText | Y.XmlElement)[] = [];
  let current = '';
  lines.forEach((raw, index) => {
    const last = index === lines.length - 1;
    // endsWith, not a regex: `/ {2,}$/` backtracks for seconds on long runs.
    const hard = !last && (raw.endsWith('\\') || raw.endsWith('  '));
    const line = raw.trim().replace(/\\$/, last ? '\\' : '');
    current += line;
    if (hard) {
      if (current) children.push(...text(current));
      children.push(new Y.XmlElement('hardBreak'));
      current = '';
    } else if (!last) {
      current += ' ';
    }
  });
  if (current.trim()) children.push(...text(current.trim()));
  if (children.length > 0) element.insert(0, children);
  return element;
}

/** Only these links are kept; anything else stays as its text. */
function safeHref(href: string): string | undefined {
  try {
    const { protocol } = new URL(href);
    return ['http:', 'https:', 'mailto:'].includes(protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

/** A piece of inline Markdown: text with marks, or a link to a page. */
type Piece = readonly [string, Marks] | Y.XmlElement;

/** Inline Markdown as text runs with marks, and links to other pages. */
function text(markdown: string): (Y.XmlText | Y.XmlElement)[] {
  const pieces: Piece[] = [];
  // Very long paragraphs skip formatting, which keeps parsing fast.
  if (markdown.length > MAX_FORMATTED) pieces.push([markdown, {}]);
  else parseInline(markdown, {}, pieces, 0);
  const out: (Y.XmlText | Y.XmlElement)[] = [];
  let run: Y.XmlText | undefined;
  let at = 0;
  for (const piece of pieces) {
    if (piece instanceof Y.XmlElement) {
      out.push(piece);
      run = undefined;
      continue;
    }
    const [value, marks] = piece;
    if (!value) continue;
    if (!run) {
      run = new Y.XmlText();
      at = 0;
      out.push(run);
    }
    // Inserting into a detached XmlText is queued until it joins a document.
    run.insert(at, value, marks);
    at += value.length;
  }
  return out;
}

/** The task a `ariadne:task/<id>` link points to, if it is one. */
function linkedTask(href: string): string | undefined {
  if (!href.startsWith(TASK_LINK_PREFIX)) return undefined;
  const id = href.slice(TASK_LINK_PREFIX.length);
  return TaskId.safeParse(id).success ? id : undefined;
}

/** A task chip; the label's key and title are kept for a deleted task. */
function taskMentionElement(id: string, label: string): Y.XmlElement {
  const text = label.replace(/\\(.)/g, '$1');
  const match = /^(T-\d+)\s*([\s\S]*)$/.exec(text);
  const element = new Y.XmlElement('taskMention');
  element.setAttribute('taskId', id);
  element.setAttribute('key', match ? match[1]! : '');
  element.setAttribute('title', match ? match[2]! : text);
  return element;
}

/** The page a `ariadne:page/<id>` link points to, if it is one. */
function linkedPage(href: string): string | undefined {
  if (!href.startsWith(PAGE_LINK_PREFIX)) return undefined;
  const id = href.slice(PAGE_LINK_PREFIX.length);
  return PageId.safeParse(id).success ? id : undefined;
}

function pageLinkElement(id: string, label: string): Y.XmlElement {
  const element = new Y.XmlElement('pageLink');
  element.setAttribute('pageId', id);
  element.setAttribute('title', label.replace(/\\(.)/g, '$1'));
  return element;
}

/*
 * Escapes, code, bold, strike, italic (underscores only between words) and
 * links with balanced parentheses. Each alternative excludes its own closing
 * character or is lazy up to it, and paragraphs are capped above, so a
 * hostile paragraph cannot make this run long.
 */
const INLINE =
  /\\([\\`*_~[\]()#>+\-.!<|])|(`+)([^`][\s\S]*?)\2|\*\*([\s\S]+?)\*\*|~~([\s\S]+?)~~|\*([^*\s][^*]*?)\*|(?<![\p{L}\p{N}])_([^_\s][^_]*?)_(?![\p{L}\p{N}])|\[((?:\\[^\n]|[^\]\\\n]){0,500})\]\(((?:[^\s()]|\([^\s()]*\)){1,2000})\)/gu;

/** Deepest nesting of marks inside marks. */
const MAX_INLINE_DEPTH = 8;

function parseInline(
  source: string,
  marks: Marks,
  out: Piece[],
  depth: number,
): void {
  if (depth > MAX_INLINE_DEPTH) {
    out.push([source, marks]);
    return;
  }
  const nested = (inner: string, more: Marks) =>
    parseInline(inner, { ...marks, ...more }, out, depth + 1);
  let last = 0;
  for (const match of source.matchAll(INLINE)) {
    const index = match.index;
    if (index > last) out.push([source.slice(last, index), marks]);
    last = index + match[0].length;
    const [, escaped, , code, bold, strike, italic, italic2, label, href] =
      match;
    if (escaped !== undefined) out.push([escaped, marks]);
    // Code takes no other marks in the editor, links included.
    else if (code !== undefined) out.push([code, { code: {} }]);
    else if (bold !== undefined) nested(bold, { bold: {} });
    else if (strike !== undefined) nested(strike, { strike: {} });
    else if (italic !== undefined || italic2 !== undefined)
      nested(italic ?? italic2!, { italic: {} });
    else if (label !== undefined && href !== undefined) {
      const page = linkedPage(href);
      const task = page ? undefined : linkedTask(href);
      if (page) {
        out.push(pageLinkElement(page, label));
      } else if (task) {
        out.push(taskMentionElement(task, label));
      } else {
        const safe = safeHref(href);
        nested(label, safe ? { link: { href: safe } } : {});
      }
    }
  }
  if (last < source.length) out.push([source.slice(last), marks]);
}
