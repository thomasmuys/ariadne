/**
 * A run's changes as a unified diff (`git diff`), split by file with each
 * line's numbers in the file before and after. The host quotes commented
 * lines from it and the app draws it, so both read a diff the same way.
 */

/** One line of a diff, by what it does. */
export interface DiffLine {
  kind: 'add' | 'remove' | 'hunk' | 'meta' | 'context';
  text: string;
  /** Its number in the file before the change; null for added lines. */
  old: number | null;
  /** Its number in the file after the change; null for removed lines. */
  new: number | null;
}

/** One file's part of a unified diff. */
export interface DiffPart {
  path: string;
  lines: DiffLine[];
}

/** A line a comment points at: its number after, or before for a removed one. */
export interface DiffLineRef {
  side: 'old' | 'new';
  line: number;
}

/**
 * Where a hunk starts in the file before and after: `@@ -12,3 +14,5 @@`.
 * Anchored and without nested repeats, so it is quick on any line.
 */
const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/**
 * The path a `diff --git a/<path> b/<path>` line names. Diffs come without
 * renames, so both sides name the same path, whatever spaces it holds.
 */
function diffPath(line: string): string {
  const both = line.slice('diff --git a/'.length);
  const length = (both.length - ' b/'.length) / 2;
  return Number.isInteger(length) && both.slice(length, length + 3) === ' b/'
    ? both.slice(0, length)
    : both.slice(both.lastIndexOf(' b/') + 3);
}

/** Reads the lines of one diff, numbering those inside hunks. */
class DiffReader {
  readonly parts: DiffPart[] = [];
  #part: DiffPart | undefined;
  #inHunk = false;
  #old = 0;
  #new = 0;

  read(text: string): void {
    if (text.startsWith('diff --git ')) {
      this.#part = { path: diffPath(text), lines: [] };
      this.parts.push(this.#part);
      this.#inHunk = false;
      return;
    }
    const part = this.#part;
    if (!part) return;
    const hunk = HUNK.exec(text);
    if (hunk) {
      this.#inHunk = true;
      this.#old = Number(hunk[1]);
      this.#new = Number(hunk[2]);
      part.lines.push(line('hunk', text, null, null));
    } else if (!this.#inHunk || text.startsWith('\\')) {
      // Before the first hunk, or "\ No newline at end of file".
      part.lines.push(line('meta', text, null, null));
    } else if (text.startsWith('+')) {
      part.lines.push(line('add', text, null, this.#new++));
    } else if (text.startsWith('-')) {
      part.lines.push(line('remove', text, this.#old++, null));
    } else if (text !== '' || part.lines.length > 0) {
      part.lines.push(line('context', text, this.#old++, this.#new++));
    }
  }
}

function line(
  kind: DiffLine['kind'],
  text: string,
  old: number | null,
  added: number | null,
): DiffLine {
  return { kind, text, old, new: added };
}

/**
 * Splits a unified diff by file, numbering each line. The path comes from
 * the `diff --git a/… b/…` line, from its `b/` side.
 */
export function splitDiff(diff: string): DiffPart[] {
  const reader = new DiffReader();
  for (const text of diff.split('\n')) reader.read(text);
  // The diff's own last newline leaves an empty line behind.
  for (const each of reader.parts)
    while (
      each.lines.length > 0 &&
      each.lines.at(-1)!.kind === 'context' &&
      each.lines.at(-1)!.text === ''
    )
      each.lines.pop();
  return reader.parts;
}

/** The line a comment would point at for a diff line; null for headers. */
export function diffLineRef(line: DiffLine): DiffLineRef | null {
  if (line.new !== null) return { side: 'new', line: line.new };
  if (line.old !== null) return { side: 'old', line: line.old };
  return null;
}

/** Where `ref` sits among a file's diff lines, or -1. */
export function findDiffLine(part: DiffPart, ref: DiffLineRef): number {
  return part.lines.findIndex((each) => {
    const own = diffLineRef(each);
    return own !== null && own.side === ref.side && own.line === ref.line;
  });
}

/** How a comment names its lines: "line 12", "lines 12–14", "old line 7". */
export function diffLinesLabel(from: DiffLineRef, to: DiffLineRef): string {
  const name = (ref: DiffLineRef) =>
    ref.side === 'old' ? `old line ${ref.line}` : `line ${ref.line}`;
  if (from.side === to.side && from.line === to.line) return name(from);
  if (from.side === to.side)
    return `${from.side === 'old' ? 'old lines' : 'lines'} ${from.line}–${to.line}`;
  return `${name(from)} to ${name(to)}`;
}
