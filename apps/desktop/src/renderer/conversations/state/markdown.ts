/**
 * The little Markdown a chat reply uses, read into blocks the view draws
 * without HTML: paragraphs, headings, lists, code blocks, and inside them
 * bold, italics, code and links. Replies come from the model, so every
 * loop below moves forward on each pass and nothing searches twice for a
 * marker it already knows is missing.
 */

/** Where a link goes: an item in the workspace or the web. */
export type LinkTarget =
  | { kind: 'project'; id: string }
  | { kind: 'page'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'conversation'; id: string }
  | { kind: 'artifact'; id: string }
  /** A mail conversation by its id in the inbox, or a new mail draft. */
  | { kind: 'mail' | 'mail-draft'; id: string }
  /** A file in a project's shared folder, by its full path. */
  | { kind: 'file'; id: string }
  | { kind: 'web'; url: string };

/**
 * What a link opens in the main window; artifacts open in their own viewer
 * and shared files in their own app.
 */
export type ItemTarget = Exclude<LinkTarget, { kind: 'artifact' | 'file' }>;

export type Inline =
  | { kind: 'text' | 'strong' | 'em' | 'code'; text: string }
  | { kind: 'link'; text: string; target: LinkTarget };

export type Block =
  | { kind: 'paragraph' | 'heading'; inlines: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ITEM_LINK = new RegExp(
  `^ariadne:(project|page|task|conversation|artifact)/(${UUID})$`,
  'i',
);

/** Where `href` leads, or undefined for anything not safe to open. */
export function linkTarget(href: string): LinkTarget | undefined {
  const item = ITEM_LINK.exec(href.trim());
  if (item)
    return {
      kind: item[1]!.toLowerCase() as
        'project' | 'page' | 'task' | 'conversation' | 'artifact',
      id: item[2]!.toLowerCase(),
    };
  if (/^https?:\/\/\S+$/i.test(href.trim()))
    return { kind: 'web', url: href.trim() };
  return undefined;
}

const LINE_END = /\r\n|\r|\n|\u2028|\u2029/g;
const HEADING = /^#{1,6}\s+/;
const BULLET = /^\s{0,3}[-*+]\s+/;
const NUMBERED = /^\s{0,3}\d{1,9}[.)]\s+/;
const FENCE = /^\s{0,3}```/;

function startsBlock(line: string): boolean {
  return (
    HEADING.test(line) ||
    BULLET.test(line) ||
    NUMBERED.test(line) ||
    FENCE.test(line)
  );
}

/** Keep the original line breaks between code lines for Copy. */
function fencedCode(lines: string[], endings: string[], start: number) {
  const body: string[] = [];
  let i = start;
  while (i < lines.length && !FENCE.test(lines[i]!)) {
    if (i > start) body.push(endings[i - 1]!);
    body.push(lines[i++]!);
  }
  return { text: body.join(''), next: i + 1 };
}

/** Reads a reply into blocks. */
export function parseMarkdown(text: string): Block[] {
  const lines = text.split(LINE_END);
  let endings: string[] | undefined;
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
    } else if (FENCE.test(line)) {
      endings ??= text.match(LINE_END) ?? [];
      const code = fencedCode(lines, endings, i + 1);
      blocks.push({ kind: 'code', text: code.text });
      i = code.next;
    } else if (HEADING.test(line)) {
      blocks.push({
        kind: 'heading',
        inlines: parseInline(line.replace(HEADING, '')),
      });
      i += 1;
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const marker = BULLET.test(line) ? BULLET : NUMBERED;
      const items: Inline[][] = [];
      while (i < lines.length && marker.test(lines[i]!))
        items.push(parseInline(lines[i++]!.replace(marker, '')));
      blocks.push({ kind: 'list', ordered: marker === NUMBERED, items });
    } else {
      const body = [line.trim()];
      i += 1;
      while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!))
        body.push(lines[i++]!.trim());
      blocks.push({ kind: 'paragraph', inlines: parseInline(body.join(' ')) });
    }
  }
  return blocks;
}

/** Reads bold, italics, code and links in one line of text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  /** Markers already known to have no closing match further on. */
  const missing = new Set<string>();
  let plain = '';
  let i = 0;
  const flush = () => {
    if (plain) out.push({ kind: 'text', text: plain });
    plain = '';
  };
  /** The end of a span opened at `i` by `open` and closed by `close`. */
  const closing = (open: string, close: string): number => {
    if (missing.has(close)) return -1;
    const end = text.indexOf(close, i + open.length);
    if (end < 0) missing.add(close);
    return end;
  };
  while (i < text.length) {
    if (text.startsWith('`', i)) {
      const end = closing('`', '`');
      if (end > i + 1) {
        flush();
        out.push({ kind: 'code', text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (text.startsWith('**', i)) {
      const end = closing('**', '**');
      if (end > i + 2) {
        flush();
        out.push({ kind: 'strong', text: text.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    } else if (text[i] === '*' && text[i + 1] !== ' ') {
      const end = closing('*', '*');
      if (end > i + 1) {
        flush();
        out.push({ kind: 'em', text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (text[i] === '[') {
      const middle = closing('[', '](');
      const end = middle < 0 ? -1 : text.indexOf(')', middle + 2);
      if (middle >= 0 && end < 0) missing.add('](');
      if (end >= 0) {
        flush();
        const label = text.slice(i + 1, middle);
        const target = linkTarget(text.slice(middle + 2, end));
        out.push(
          target
            ? { kind: 'link', text: label, target }
            : { kind: 'text', text: label },
        );
        i = end + 1;
        continue;
      }
    }
    plain += text[i];
    i += 1;
  }
  flush();
  return out;
}
