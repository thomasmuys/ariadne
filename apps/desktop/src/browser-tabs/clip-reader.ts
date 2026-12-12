import { MAX_CAPTURE_SELECTION } from '@ariadne/contracts';
import type { ClipMode } from './browser-state.ts';

/**
 * Reads what to clip from a web page, as Markdown. It runs inside the web
 * page, in a world of its own (`clipScript`), so the page's scripts can't
 * change what it calls, but everything it reads is the page's and untrusted:
 * every loop is capped and the text is escaped, so it reads back as text.
 *
 * The functions here are sent to the page as source, so each may use only
 * DOM globals and the other functions listed in `clipScript`: no imports, no
 * module constants.
 */

/** Caps on what one clip reads; the host refuses more than it takes. */
export interface ClipLimits {
  /** Longest Markdown returned. */
  chars: number;
  /** Most plain text quick capture can save as a separate page. */
  selection: number;
  /**
   * Most blocks, counted as the host counts them: each list item, table
   * cell and quoted block counts too. The host takes 2000 at most.
   */
  blocks: number;
  /**
   * Longest paragraph, as Markdown: the host keeps longer ones as plain
   * text, where the escapes would show. Longer text is split at a space.
   */
  paragraph: number;
  /** Most elements and text nodes looked at. */
  nodes: number;
  /** Deepest nesting followed; deeper content is left out. */
  depth: number;
}

export interface ClipText {
  markdown: string;
  /** Some of the content was left out to stay within the limits. */
  truncated: boolean;
  fullSelection?: string;
}

/** Collects blocks of Markdown while walking a page, within the limits. */
interface ClipWriter {
  blocks: string[];
  /** Blocks as the host counts them (`ClipLimits.blocks`). */
  units: number;
  chars: number;
  nodes: number;
  limits: ClipLimits;
  truncated: boolean;
  /** Article mode: leave out navigation, sidebars and footers. */
  article: boolean;
}

export function readClip(mode: ClipMode, limits: ClipLimits): ClipText {
  const writer: ClipWriter = {
    blocks: [],
    units: 0,
    chars: 0,
    nodes: 0,
    limits,
    truncated: false,
    article: mode === 'article',
  };
  const root = writer.article ? clipArticle() : clipSelection();
  if (root) clipBlocks(root, writer, 0);
  const clip: ClipText = {
    markdown: writer.blocks.join('\n\n'),
    truncated: writer.truncated,
  };
  // Snapshot the visible text now. The selection can change before Save.
  if (mode === 'capture' && clip.truncated) {
    const text = window.getSelection()?.toString();
    if (text && text.length <= limits.selection) clip.fullSelection = text;
  }
  return clip;
}

/**
 * A copy of the selected content inside an element of the kind it was
 * selected from, so a part of a list, code block or heading keeps its kind.
 */
function clipSelection(): Element | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return undefined;
  }
  const common = selection.getRangeAt(0).commonAncestorContainer;
  const element = common instanceof Element ? common : common.parentElement;
  let kind: string | undefined;
  if (element?.matches('ul, ol, table, thead, tbody, tfoot, tr')) {
    kind = element.closest('ul, ol, table')?.tagName;
  } else {
    const inside = element?.closest(
      'pre, h1, h2, h3, h4, h5, h6, li, blockquote',
    );
    kind = inside?.tagName === 'LI' ? 'P' : inside?.tagName;
  }
  const box = document.createElement('div');
  const holder = kind ? document.createElement(kind) : box;
  if (holder !== box) box.append(holder);
  for (let i = 0; i < selection.rangeCount; i++) {
    holder.append(selection.getRangeAt(i).cloneContents());
  }
  return box;
}

/** The page's main article: its longest `article`, then `main`, then the body. */
function clipArticle(): Element | undefined {
  let best: Element | undefined;
  let bestLength = 0;
  for (const article of document.querySelectorAll('article')) {
    const length = article.textContent.length;
    if (length > bestLength) {
      best = article;
      bestLength = length;
    }
  }
  return best ?? document.querySelector('main, [role="main"]') ?? document.body;
}

/** Whether an element holds no content worth clipping. */
function clipSkipped(element: Element, writer: ClipWriter): boolean {
  if (
    element.matches(
      'script, style, noscript, template, svg, canvas, iframe, object, embed, video, audio, img, picture, form, button, input, select, textarea, dialog',
    )
  ) {
    return true;
  }
  if (!writer.article) return false;
  if (element.closest('[hidden], [aria-hidden="true"]')) return true;
  if (
    element.isConnected &&
    typeof element.checkVisibility === 'function' &&
    !element.checkVisibility()
  ) {
    return true;
  }
  return element.matches(
    'nav, aside, footer, [role="navigation"], [role="complementary"], [role="contentinfo"], [role="banner"], [role="search"], body > header',
  );
}

/** Adds a block that counts as `units` blocks, unless that would pass a limit. */
function clipPush(writer: ClipWriter, block: string, units = 1): boolean {
  const { limits } = writer;
  if (!block.trim()) return true;
  if (
    writer.units + units > limits.blocks ||
    writer.chars + block.length + 2 > limits.chars
  ) {
    writer.truncated = true;
    return false;
  }
  writer.blocks.push(block);
  writer.units += units;
  writer.chars += block.length + 2;
  return true;
}

/** Counts one more node looked at; false once there were too many. */
function clipVisit(writer: ClipWriter): boolean {
  writer.nodes++;
  if (writer.nodes > writer.limits.nodes) writer.truncated = true;
  return !writer.truncated;
}

/** Walks `parent`'s children, turning blocks into Markdown and gathering text between them into paragraphs. */
function clipBlocks(parent: Element, writer: ClipWriter, depth: number): void {
  if (depth > writer.limits.depth) {
    writer.truncated = true;
    return;
  }
  let text = '';
  const flush = () => {
    const paragraph = text
      .split('\n')
      // Spaces between inline elements add up; one is enough.
      .map((line) => clipEscapeStart(line.replace(/ {2,}/g, ' ').trim()))
      .filter(Boolean)
      .join('\\\n');
    text = '';
    return clipPush(writer, paragraph);
  };
  const size = writer.limits.paragraph;
  for (const node of parent.childNodes) {
    if (!clipVisit(writer)) return;
    if (node instanceof Element && clipIsBlock(node)) {
      if (
        !clipSkipped(node, writer) &&
        !(flush() && clipBlock(node, writer, depth + 1))
      )
        return;
      continue;
    }
    const piece = clipPiece(node, writer, depth + 1);
    // Split between pieces, never inside one's marks; long text at a space.
    if (text.length + piece.length > size && !flush()) return;
    for (const [index, chunk] of clipChunks(piece, size).entries()) {
      if (index > 0 && !flush()) return;
      text += chunk;
    }
  }
  flush();
}

/** The Markdown for a text node or an element inside text. */
function clipPiece(node: ChildNode, writer: ClipWriter, depth: number): string {
  if (node instanceof Element) {
    return clipSkipped(node, writer) ? '' : clipElement(node, writer, depth);
  }
  return node.nodeType === Node.TEXT_NODE ? clipText(node.textContent) : '';
}

/** Escaped text cut at spaces into parts of at most `size` characters. */
function clipChunks(text: string, size: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > size) {
    let at = rest.lastIndexOf(' ', size);
    if (at <= 0) {
      // No space: cut, but never between a backslash and what it escapes.
      at = size;
      let slashes = 0;
      while (slashes < at && rest[at - 1 - slashes] === '\\') slashes++;
      if (slashes % 2 === 1) at--;
    }
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return [...parts, rest];
}

function clipIsBlock(element: Element): boolean {
  return element.matches(
    'address, article, blockquote, center, dd, details, div, dl, dt, figcaption, figure, h1, h2, h3, h4, h5, h6, header, hgroup, hr, li, main, ol, p, pre, section, summary, table, ul',
  );
}

/** Adds one block element; false once a limit is reached. */
function clipBlock(
  element: Element,
  writer: ClipWriter,
  depth: number,
): boolean {
  const tag = element.tagName;
  if (/^H[1-6]$/.test(tag)) {
    const level = Math.min(Number(tag[1]), 3);
    const title = clipInline(element, writer, depth).replace(/\n/g, ' ');
    return (
      !title.trim() || clipPush(writer, `${'#'.repeat(level)} ${title.trim()}`)
    );
  }
  if (tag === 'HR') return clipPush(writer, '---');
  if (tag === 'PRE') return clipPush(writer, clipCode(element));
  if (tag === 'UL' || tag === 'OL') return clipList(element, writer, depth);
  if (tag === 'TABLE') return clipTable(element, writer);
  if (tag === 'BLOCKQUOTE') {
    const inner: ClipWriter = {
      ...writer,
      blocks: [],
      units: 0,
      limits: {
        ...writer.limits,
        blocks: writer.limits.blocks - writer.units - 1,
      },
    };
    clipBlocks(element, inner, depth);
    writer.nodes = inner.nodes;
    writer.truncated = inner.truncated;
    const quote = inner.blocks
      .map((block) => block.replace(/^/gm, '> '))
      .join('\n>\n');
    return clipPush(writer, quote, inner.units + 1) && !writer.truncated;
  }
  clipBlocks(element, writer, depth);
  return !writer.truncated;
}

/** A list as Markdown items; lists inside its items follow as items too. */
function clipList(list: Element, writer: ClipWriter, depth: number): boolean {
  const lines: string[] = [];
  const addItems = (from: Element, level: number) => {
    let number = 1;
    for (const item of from.children) {
      if (!clipVisit(writer) || level > writer.limits.depth) return;
      if (item.tagName !== 'LI' || clipSkipped(item, writer)) continue;
      if (writer.units + lines.length + 2 > writer.limits.blocks) {
        writer.truncated = true;
        return;
      }
      const marker = from.tagName === 'OL' ? `${number++}.` : '-';
      const text = clipInline(item, writer, level, 'ul, ol').replace(
        /\n/g,
        ' ',
      );
      if (text.trim()) lines.push(`${marker} ${text.trim()}`);
      for (const nested of item.querySelectorAll(':scope > ul, :scope > ol')) {
        addItems(nested, level + 1);
      }
    }
  };
  addItems(list, depth);
  const units = lines.length + 1;
  return clipPush(writer, lines.join('\n'), units) && !writer.truncated;
}

/** A table as a Markdown table of plain text, its first row as the header. */
function clipTable(table: Element, writer: ClipWriter): boolean {
  const rows: string[][] = [];
  let width = 0;
  for (const row of table.querySelectorAll('tr')) {
    if (row.closest('table') !== table) continue;
    if (!clipVisit(writer)) break;
    const cells = [...row.children]
      .filter((cell) => cell.matches('td, th'))
      .slice(0, 20)
      .map((cell) => clipText(cell.textContent).trim() || ' ');
    if (cells.length === 0) continue;
    // Each cell counts, and every row has the widest row's cells.
    const wider = Math.max(width, cells.length);
    if (writer.units + (rows.length + 1) * wider + 1 > writer.limits.blocks) {
      writer.truncated = true;
      break;
    }
    width = wider;
    rows.push(cells);
  }
  if (rows.length === 0) return true;
  const line = (row: string[]) =>
    `| ${[...row, ...Array<string>(width - row.length).fill(' ')].join(' | ')} |`;
  const [head, ...body] = rows;
  const rule = `|${' --- |'.repeat(width)}`;
  return clipPush(
    writer,
    [line(head ?? []), rule, ...body.map(line)].join('\n'),
    rows.length * width + 1,
  );
}

/** A code block, fenced with more backticks than any run inside it. */
function clipCode(pre: Element): string {
  const code = pre.textContent.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  let longest = 0;
  for (const run of code.match(/`+/g) ?? [])
    longest = Math.max(longest, run.length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const named = `${pre.className} ${pre.querySelector('code')?.className ?? ''}`;
  const language =
    /(?:^|\s)(?:language|lang)-([\w+#.-]{1,40})/.exec(named)?.[1] ?? '';
  return `${fence}${language}\n${code}\n${fence}`;
}

/**
 * The Markdown for text and inline elements inside `element`, with bold,
 * italic, strike, code and web links. Line breaks come back as `\n`.
 * Elements matching `leave` are left out (lists inside a list item).
 */
function clipInline(
  element: Element,
  writer: ClipWriter,
  depth: number,
  leave = '',
): string {
  if (depth > writer.limits.depth) {
    writer.truncated = true;
    return '';
  }
  let out = '';
  for (const node of element.childNodes) {
    if (!clipVisit(writer)) break;
    if (node instanceof Element) {
      if (!leave || !node.matches(leave)) {
        out += clipElement(node, writer, depth + 1, leave);
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      out += clipText(node.textContent);
    }
  }
  return out;
}

/** One element inside text as Markdown, its marks around its content. */
function clipElement(
  element: Element,
  writer: ClipWriter,
  depth: number,
  leave = '',
): string {
  if (clipSkipped(element, writer)) return '';
  if (element.tagName === 'BR') return '\n';
  if (element.matches('code, kbd, samp, tt')) {
    // Code keeps its text as is; escapes inside it would show.
    const code = element.textContent.replace(/\s+/g, ' ').trim();
    // A code span can't hold backticks in a form the host reads back.
    return code.includes('`') ? clipEscape(code) : code && `\`${code}\``;
  }
  const inner = clipInline(element, writer, depth, leave);
  if (clipIsBlock(element)) return ` ${inner} `;
  if (element.matches('strong, b')) return clipWrap(inner, '**');
  if (element.matches('em, i, cite')) return clipWrap(inner, '*');
  if (element.matches('s, del, strike')) return clipWrap(inner, '~~');
  if (element.tagName === 'A') return clipLink(element, inner);
  return inner;
}

/** Puts `marker` around `inner`, keeping its outer spaces outside. */
function clipWrap(inner: string, marker: string): string {
  const core = inner.trim();
  if (!core) return inner;
  const lead = inner.slice(0, inner.length - inner.trimStart().length);
  const trail = inner.slice(inner.trimEnd().length);
  return `${lead}${marker}${core}${marker}${trail}`;
}

/** A link to a web page; anything else keeps only its text. */
function clipLink(link: Element, inner: string): string {
  const core = inner.trim();
  const href = link instanceof HTMLAnchorElement ? link.href : '';
  if (!core || !/^https?:\/\//i.test(href)) return inner;
  // The host reads a link's address up to a space or an unmatched bracket.
  const safe = href.replace(
    /[()\s<>]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );
  if (safe.length > 2000) return inner;
  const lead = inner.slice(0, inner.length - inner.trimStart().length);
  const trail = inner.slice(inner.trimEnd().length);
  return `${lead}[${core.replace(/\n/g, ' ')}](${safe})${trail}`;
}

/** Text as one escaped line, its runs of white space made single spaces. */
function clipText(text: string | null): string {
  return clipEscape((text ?? '').replace(/\s+/g, ' '));
}

/** Escapes characters that would start Markdown formatting. */
function clipEscape(text: string): string {
  return text.replace(/[\\`*_~[\]<>|$]/g, '\\$&');
}

/** Escapes a line that would start a heading, list, quote or rule. */
function clipEscapeStart(line: string): string {
  const marker = /^(#{1,6}(\s|$)|[-+]|\d{1,9}[.)](?=\s|$))/.exec(line);
  if (!marker) return line;
  const at = marker[0].search(/[#+.)-]/);
  return `${line.slice(0, at)}\\${line.slice(at)}`;
}

/** Most of each limit one clip reads. */
export const CLIP_LIMITS: ClipLimits = {
  chars: 190_000,
  selection: MAX_CAPTURE_SELECTION,
  blocks: 1500,
  paragraph: 4000,
  nodes: 50_000,
  depth: 60,
};

/**
 * The script that reads a clip inside a web page: the functions above as
 * source, then a call. Evaluates to a `ClipText`.
 */
export function clipScript(mode: ClipMode): string {
  const parts = [
    readClip,
    clipSelection,
    clipArticle,
    clipSkipped,
    clipPush,
    clipVisit,
    clipBlocks,
    clipPiece,
    clipChunks,
    clipIsBlock,
    clipBlock,
    clipList,
    clipTable,
    clipCode,
    clipInline,
    clipElement,
    clipWrap,
    clipLink,
    clipText,
    clipEscape,
    clipEscapeStart,
  ];
  return `(() => {\n${parts.map(String).join('\n')}\nreturn ${readClip.name}(${JSON.stringify(mode)}, ${JSON.stringify(CLIP_LIMITS)});\n})()`;
}

/** What the script gave back, checked and cut to `maxLength`; undefined when it is not a `ClipText`. */
export function parseClipText(
  value: unknown,
  maxLength: number,
): ClipText | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { markdown, truncated, fullSelection } = value as Record<
    string,
    unknown
  >;
  if (typeof markdown !== 'string' || typeof truncated !== 'boolean') {
    return undefined;
  }
  const clip: ClipText = {
    markdown: markdown.slice(0, maxLength),
    truncated: truncated || markdown.length > maxLength,
  };
  if (
    clip.truncated &&
    typeof fullSelection === 'string' &&
    fullSelection.length <= MAX_CAPTURE_SELECTION &&
    fullSelection.trim()
  ) {
    clip.fullSelection = fullSelection;
  }
  return clip;
}
