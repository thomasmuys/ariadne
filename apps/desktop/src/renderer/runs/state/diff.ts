/** One line of a diff, by what it does. */
export interface DiffLine {
  kind: 'add' | 'remove' | 'hunk' | 'meta' | 'context';
  text: string;
}

/** One file's part of a unified diff. */
export interface DiffPart {
  path: string;
  lines: DiffLine[];
}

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

/**
 * Splits a unified diff (`git diff`) by file. The path comes from the
 * `diff --git a/… b/…` line, from its `b/` side.
 */
export function splitDiff(diff: string): DiffPart[] {
  const parts: DiffPart[] = [];
  let part: DiffPart | undefined;
  let inHunk = false;
  for (const text of diff.split('\n')) {
    if (text.startsWith('diff --git ')) {
      part = { path: diffPath(text), lines: [] };
      parts.push(part);
      inHunk = false;
      continue;
    }
    if (!part) continue;
    if (text.startsWith('@@')) {
      inHunk = true;
      part.lines.push({ kind: 'hunk', text });
    } else if (!inHunk) {
      part.lines.push({ kind: 'meta', text });
    } else if (text.startsWith('+')) {
      part.lines.push({ kind: 'add', text });
    } else if (text.startsWith('-')) {
      part.lines.push({ kind: 'remove', text });
    } else if (text !== '' || part.lines.length > 0) {
      part.lines.push({ kind: 'context', text });
    }
  }
  // The diff's own last newline leaves an empty line behind.
  for (const each of parts)
    while (
      each.lines.length > 0 &&
      each.lines.at(-1)!.kind === 'context' &&
      each.lines.at(-1)!.text === ''
    )
      each.lines.pop();
  return parts;
}
