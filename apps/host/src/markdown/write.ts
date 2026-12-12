import {
  ARTIFACT_EMBED_NODE,
  COMMENT_MARK,
  FILE_NODE,
  MATH_BLOCK_NODE,
  MATH_INLINE_NODE,
  PAGE_CONTENT_FIELD,
  TASKS_BLOCK_NODE,
  DATABASE_BLOCK_NODE,
  WEB_EMBED_NODE,
} from '@ariadne/contracts';
import * as Y from 'yjs';
import { artifactMarkdown } from '../artifacts/markdown.ts';
import { fileMarkdown } from '../files/markdown.ts';
import { chipMarkdown, escape, type Chips } from './chips.ts';
import { inlineMathMarkdown, mathBlockMarkdown } from './math.ts';
import { tasksBlockMarkdown } from './tasks-block.ts';
import { databaseBlockMarkdown } from './database-block.ts';
import { webEmbedMarkdown } from './web-embed.ts';

/*
 * Pages are Tiptap documents stored by y-prosemirror: each block is an
 * XmlElement named after its node type, text is XmlText with marks as
 * attributes ({ bold: {} }, { link: { href } }). Agents read Markdown, so
 * this writes a page as Markdown for the common blocks; parse.ts reads it
 * back.
 */

type Marks = Record<string, unknown>;

interface Op {
  insert?: unknown;
  attributes?: Marks;
}

/**
 * The page as Markdown. Blocks it cannot express become plain text. Chips
 * become links (`[Title](ariadne:page/<id>)`, `[T-12 Title](ariadne:task/<id>)`,
 * `ariadne:conversation/<id>`, `ariadne:mail/<Message-ID>`) with the
 * current title from the lookups, and tasks blocks name their label when
 * `labels` knows it.
 */
export function toMarkdown(
  doc: Y.Doc,
  lookups: { [K in keyof Chips]?: Chips[K] | undefined } = {},
): string {
  const none = () => undefined;
  const chips: Chips = {
    titleOf: lookups.titleOf ?? none,
    taskOf: lookups.taskOf ?? none,
    conversationOf: lookups.conversationOf ?? none,
    mailOf: lookups.mailOf ?? none,
    labels: lookups.labels,
  };
  return blocks(doc.getXmlFragment(PAGE_CONTENT_FIELD).toArray(), chips)
    .join('\n\n')
    .trim();
}

// ── Blocks ────────────────────────────────────────────────────────────────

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

/** The blocks inside `node`, as Markdown separated by blank lines. */
function body(node: Y.XmlElement, chips: Chips): string {
  return blocks(node.toArray(), chips).join('\n\n');
}

/** Writes one kind of block; undefined leaves it out. */
type Writer = (node: Y.XmlElement, chips: Chips) => string | undefined;

const WRITERS: Record<string, Writer> = {
  paragraph: (node, chips) => escapeStart(inline(node, chips)),
  heading,
  bulletList: list,
  orderedList: list,
  taskList,
  blockquote: (node, chips) => quoted(body(node, chips)),
  codeBlock,
  horizontalRule: () => '---',
  callout,
  details: toggle,
  columnList: columns,
  table,
  image: (node) =>
    `![${escape(attrText(node, 'alt'))}](${attrText(node, 'src')})`,
  videoEmbed: (node) =>
    `[Video: ${attrText(node, 'provider')} ${attrText(node, 'videoId')}]`,
  linkCard,
  [FILE_NODE]: fileMarkdown,
  [ARTIFACT_EMBED_NODE]: artifactMarkdown,
  [TASKS_BLOCK_NODE]: (node, chips) => tasksBlockMarkdown(node, chips.labels),
  [DATABASE_BLOCK_NODE]: (node, chips) =>
    databaseBlockMarkdown(node, chips.titleOf),
  [WEB_EMBED_NODE]: webEmbedMarkdown,
  [MATH_BLOCK_NODE]: mathBlockMarkdown,
};

function block(node: Y.XmlElement, chips: Chips): string | undefined {
  const writer = Object.hasOwn(WRITERS, node.nodeName)
    ? WRITERS[node.nodeName]
    : undefined;
  return (writer ?? unknownBlock)(node, chips);
}

/** Unknown containers: keep their text. */
function unknownBlock(node: Y.XmlElement, chips: Chips): string | undefined {
  const inner = blocks(node.toArray(), chips);
  return inner.length > 0
    ? inner.join('\n\n')
    : inline(node, chips) || undefined;
}

/**
 * An attribute as text: strings as they are, numbers and booleans written
 * out, anything else (missing, or an object no editor stores) empty.
 */
function attrText(node: Y.XmlElement, name: string): string {
  const value = node.getAttribute(name) as unknown;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return '';
}

function heading(node: Y.XmlElement, chips: Chips): string {
  const level = Math.min(
    Math.max(Number(node.getAttribute('level')) || 1, 1),
    6,
  );
  return `${'#'.repeat(level)} ${inline(node, chips)}`;
}

function list(node: Y.XmlElement, chips: Chips): string {
  const start = Number(node.getAttribute('start')) || 1;
  return childElements(node)
    .map((item, i) => {
      const marker = node.nodeName === 'orderedList' ? `${start + i}.` : '-';
      const text = body(item, chips);
      return `${marker} ${indent(text, ' '.repeat(marker.length + 1))}`;
    })
    .join('\n');
}

function taskList(node: Y.XmlElement, chips: Chips): string {
  return childElements(node)
    .map((item) => {
      const checked = item.getAttribute('checked') as unknown;
      const box = checked === true || checked === 'true' ? '[x]' : '[ ]';
      return `- ${box} ${indent(body(item, chips), '  ')}`;
    })
    .join('\n');
}

/** Each line behind `> `, and an empty one as a bare `>`. */
function quoted(text: string): string {
  return text
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function codeBlock(node: Y.XmlElement): string {
  const language = node.getAttribute('language') as unknown;
  const code = node
    .toArray()
    .map((child) => (child instanceof Y.XmlText ? String(child) : ''))
    .join('');
  const fence = code.includes('```') ? '~~~' : '```';
  return `${fence}${typeof language === 'string' ? language : ''}\n${code}\n${fence}`;
}

/** The kinds of callout, as GitHub writes them: `> [!WARNING]`. */
const CALLOUT_KINDS = new Set([
  'NOTE',
  'TIP',
  'IMPORTANT',
  'WARNING',
  'CAUTION',
]);

/** A callout in GitHub's alert syntax, which agents and GitHub both read. */
function callout(node: Y.XmlElement, chips: Chips): string {
  const kind = attrText(node, 'kind').toUpperCase();
  const tag = CALLOUT_KINDS.has(kind) ? kind : 'NOTE';
  const text = body(node, chips);
  return quoted(text ? `[!${tag}]\n${text}` : `[!${tag}]`);
}

function linkCard(node: Y.XmlElement): string {
  const url = attrText(node, 'url');
  const title = attrText(node, 'title') || url;
  return `[${escape(title)}](${url})`;
}

function childElements(node: Y.XmlElement): Y.XmlElement[] {
  return node
    .toArray()
    .filter((child): child is Y.XmlElement => child instanceof Y.XmlElement);
}

/**
 * Columns between HTML comments, which any Markdown reader skips, so the
 * columns' blocks read in order (see parse/columns.ts). Widths are written
 * only once the user has set them.
 */
function columns(node: Y.XmlElement, chips: Chips): string {
  const parts = childElements(node).filter(
    (part) => part.nodeName === 'column',
  );
  const shares = parts.map((part) => part.getAttribute('width') as unknown);
  const sized = shares.every((share) => typeof share === 'number' && share > 0);
  const out = ['<!-- columns -->'];
  parts.forEach((part, index) => {
    const share = shares[index] as number;
    out.push(
      sized
        ? `<!-- column ${Math.round(share * 1000) / 10}% -->`
        : '<!-- column -->',
    );
    const text = body(part, chips);
    if (text) out.push(text);
  });
  out.push('<!-- /columns -->');
  return out.join('\n\n');
}

/** A toggle as HTML `<details>`, which GitHub folds too. */
function toggle(node: Y.XmlElement, chips: Chips): string {
  const parts = childElements(node);
  const summary = parts.find((part) => part.nodeName === 'detailsSummary');
  const content = parts.find((part) => part.nodeName === 'detailsContent');
  // Only `</summary>` could end the summary early.
  const title = summary
    ? inline(summary, chips).replace(/<\/summary/gi, '\\</summary')
    : '';
  const text = content ? body(content, chips) : '';
  return [
    '<details>',
    `<summary>${title}</summary>`,
    ...(text ? ['', text] : []),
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

// ── Escaping ──────────────────────────────────────────────────────────────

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

// ── Inline ────────────────────────────────────────────────────────────────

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
    if (last?.key === key) last.insert += op.insert;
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
    } else if (child instanceof Y.XmlElement) {
      out +=
        child.nodeName === 'hardBreak'
          ? lineBreak
          : child.nodeName === MATH_INLINE_NODE
            ? inlineMathMarkdown(child)
            : chipMarkdown(child, chips);
    }
  }
  return out;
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
  // A `=` at either end would join the markers (`===x==`).
  if ('highlight' in marks) out = `==${out.replace(/^=|=$/g, '\\=')}==`;
  const link = marks.link as { href?: unknown } | undefined;
  if (link && typeof link.href === 'string') out = `[${out}](${link.href})`;
  return `${lead}${out}${trail}`;
}
